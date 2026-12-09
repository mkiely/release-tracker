// The upsert engine: applies a TeamSyncPayload (POST /teams/sync) onto local
// AppState. Pure and immutable — returns a new state plus a SyncResult tally.
//
// Policy (see documents/connector-sync-design.md):
//  - Match by externalId, scoped to (team × entity type); builds are org-level and
//    match across the whole store.
//  - External wins: matched synced fields are overwritten.
//  - Locally-created entities (externalId === null) are never matched or touched.
//  - No deletion of synced-but-now-missing entities (no tombstones). A team's plan
//    has no release boundary, so normal carry-over no longer leaves stale copies.
//  - The connector is the calendar authority: incoming sprints are created on
//    demand, and their dates are written (external wins). `daysOff`, the
//    planned-velocity baseline and the readings stay app-owned. One calendar per
//    team, so each external sprint has exactly one local sprint.
//  - Items with an unresolved work stream are skipped + warned; an unresolved or
//    unset sprint lands the item in the backlog (sprintId null).
//  - Dirty writeable fields on matched items are preserved (local push pending).
//  - Team: the payload's team IS the plan's team, updated in place — external id
//    and name, and members upserted by externalId. Velocity and each member's
//    nonContributing are app-owned.
//  - Builds: upserted into the org catalog (AppState.builds) — label, freeze date
//    and retired are all connector-owned. A stream's `targetBuild` is too.

import type { AppState, Build, ItemType, Member, Release, Sprint, Team, WorkItem, WorkStream } from '../types';
import { planOf } from '../lib/plan';
import { uid } from '../lib/dates';
import { CANONICAL_BY_FIELD, CANONICAL_FIELDS, canonicalBaseline, recomputeDirty, type CanonicalView } from '../lib/connectorFields';
import type { MappedBuild, MappedItem, SyncResult, TeamSyncPayload } from './schema';

/** External-id → local-id lookups for resolving a MappedItem's refs. */
export interface ExtMaps {
  wsByExt: Map<string, string>;
  sprintByExt: Map<string, string>;
  memberByExt: Map<string, string>;
}

/** Build ref lookups from a release's already-synced entities (each carrying an
 *  externalId). Used by the single-item create path; full sync builds them
 *  incrementally as it upserts streams/sprints/members. */
function buildExtMaps(release: Release, teams: Team[]): ExtMaps {
  const wsByExt = new Map<string, string>();
  for (const ws of release.workStreams) if (ws.externalId) wsByExt.set(ws.externalId, ws.id);
  const sprintByExt = new Map<string, string>();
  for (const s of release.sprints) if (s.externalId) sprintByExt.set(s.externalId, s.id);
  const memberByExt = new Map<string, string>();
  const team = teams.find((t) => t.id === release.teamId);
  for (const m of team?.members ?? []) if (m.externalId) memberByExt.set(m.externalId, m.id);
  return { wsByExt, sprintByExt, memberByExt };
}

/** Normalize a wire itemType (whose `id` is optional) to the app's ItemType. */
function mapItemType(it: MappedItem['fields']['itemType']): ItemType | null {
  return it ? { id: it.id ?? null, label: it.label } : null;
}

/** A stable fingerprint of the connector-derived content of an item. Used to tell
 *  a genuine update from a no-op re-sync (every matched item used to count as
 *  "updated" even when nothing changed). `syncedValues`/`dirtyFields` are derived
 *  bookkeeping, not item content, so they're excluded. */
function itemFingerprint(i: WorkItem): string {
  return JSON.stringify([
    i.key, i.descriptionFormat, i.build, i.externalUrl, i.itemType,
    // A moved updatedAt is the backend telling us the item changed — including it
    // catches upstream edits to fields the app doesn't model at all.
    i.createdISO, i.updatedISO, i.createdBy,
    i.points, i.sprintId, i.workStreamId, i.assignedMemberId,
    i.status, i.statusNative, i.subject, i.description, i.attributes,
  ]);
}

/**
 * Resolve one MappedItem's refs and insert or update it in `items` (mutated in
 * place). Returns the outcome so callers can tally results. Read-only fields are
 * always overwritten (external wins); dirty writeable fields are preserved.
 */
export function upsertItem(
  items: WorkItem[],
  m: MappedItem,
  releaseId: string,
  maps: ExtMaps,
  writeableItemFields: string[],
): { status: 'created' | 'updated' | 'unchanged' | 'skipped'; warning?: string } {
  let workStreamId: string | null;
  if (m.extWorkStreamId == null) {
    workStreamId = null;
  } else {
    const resolved = maps.wsByExt.get(m.extWorkStreamId);
    if (resolved === undefined) {
      return { status: 'skipped', warning: `Item ${m.fields.key} skipped: unresolved work stream (${m.extWorkStreamId}).` };
    }
    workStreamId = resolved;
  }

  let sprintId: string | null = null; // backlog by default
  let warning: string | undefined;
  if (m.extSprintId != null) {
    const resolved = maps.sprintByExt.get(m.extSprintId);
    if (resolved === undefined) {
      warning = `Item ${m.fields.key}: sprint ${m.extSprintId} not mapped; left with no sprint.`;
    } else {
      sprintId = resolved;
    }
  }

  const assignedMemberId = m.extAssigneeId != null ? (maps.memberByExt.get(m.extAssigneeId) ?? null) : null;
  const statusNative = m.fields.statusNative ? { id: m.fields.statusNative.id, label: m.fields.statusNative.label } : null;

  // The incoming external values, in the canonical view shape — the single source
  // for both the dirty-aware overwrite and the synced baseline below.
  const incoming: CanonicalView = {
    points: m.fields.points ?? null,
    sprintId,
    workStreamId,
    assignedMemberId,
    status: m.fields.status,
    statusNative,
    subject: m.fields.subject,
    description: m.fields.description,
  };
  const writeable = new Set(writeableItemFields);
  // The baseline a pending push diverges from: every writeable canonical field's
  // incoming value plus any writeable vocabulary value the connector sent.
  const baseline = () => canonicalBaseline(incoming, writeable, m.attributes);

  const existing = items.find((i) => i.teamId === releaseId && i.externalId === m.externalId);
  if (existing) {
    const before = itemFingerprint(existing);
    // Connector-owned fields (never writeable) — external always wins.
    existing.key = m.fields.key;
    existing.descriptionFormat = m.fields.descriptionFormat ?? 'text';
    existing.build = m.fields.build ?? null;
    existing.externalUrl = m.fields.url ?? null;
    existing.itemType = mapItemType(m.fields.itemType);
    existing.createdISO = m.fields.createdAt ?? null;
    existing.updatedISO = m.fields.updatedAt ?? null;
    existing.createdBy = m.fields.createdBy ?? null;
    // Dirty-aware: external wins on every canonical field except those locally
    // dirty (pending push), which keep their local value.
    const dirty = new Set(existing.dirtyFields.filter((f) => writeable.has(f)));
    for (const c of CANONICAL_FIELDS) {
      if (!dirty.has(c.field)) c.apply(existing, incoming);
    }
    // Vocabulary values: external wins except for dirty (non-canonical) keys.
    const nextAttributes = { ...(m.attributes ?? {}) };
    for (const key of dirty) {
      if (CANONICAL_BY_FIELD.has(key)) continue;
      if (existing.attributes && key in existing.attributes) nextAttributes[key] = existing.attributes[key];
    }
    existing.attributes = nextAttributes;
    existing.syncedValues = baseline();
    // A dirty value the connector now holds too is no longer a pending change — most
    // often a push that landed after the last backup, restored from that backup.
    // Clearing it here is what makes "pull before you push" safe after a restore.
    // Only existing flags are reconsidered: a pull never invents a pending edit.
    const dirtyAttrKeys = new Set([...dirty].filter((k) => !CANONICAL_BY_FIELD.has(k)));
    const stillDiverged = new Set(recomputeDirty(existing, existing, writeable, existing.attributes, dirtyAttrKeys));
    existing.dirtyFields = existing.dirtyFields.filter((f) => stillDiverged.has(f));
    const changed = itemFingerprint(existing) !== before;
    return { status: changed ? 'updated' : 'unchanged', warning };
  }

  items.push({
    id: uid('it'),
    teamId: releaseId,
    workStreamId,
    sprintId,
    key: m.fields.key,
    subject: m.fields.subject,
    description: m.fields.description,
    descriptionFormat: m.fields.descriptionFormat ?? 'text',
    status: m.fields.status,
    points: m.fields.points ?? null,
    externalId: m.externalId,
    assignedMemberId,
    build: m.fields.build ?? null,
    externalUrl: m.fields.url ?? null,
    itemType: mapItemType(m.fields.itemType),
    createdISO: m.fields.createdAt ?? null,
    updatedISO: m.fields.updatedAt ?? null,
    createdBy: m.fields.createdBy ?? null,
    blockedSinceISO: null, // app-owned, observed by the store; never set by sync
    statusNative,
    dirtyFields: [],
    syncedValues: baseline(),
    attributes: m.attributes ?? {},
  });
  return { status: 'created', warning };
}

/**
 * Apply a single connector-created item (the MappedItem returned by the create
 * endpoint) onto local state, reconciling it as a synced item. Refs are resolved
 * against the release's existing entities. Returns the inserted item (or null on
 * an unresolved/missing release).
 */
export function applyCreatedItem(
  state: AppState,
  releaseId: string,
  mapped: MappedItem,
  writeableItemFields: string[] = [],
): { next: AppState; item: WorkItem | null; warning?: string } {
  const team = state.teams.find((t) => t.id === releaseId);
  if (!team) return { next: state, item: null, warning: `Team ${releaseId} not found.` };
  const release = planOf(team);
  const maps = buildExtMaps(release, state.teams);
  const items = state.items.map((i) => ({ ...i }));
  const { status, warning } = upsertItem(items, mapped, releaseId, maps, writeableItemFields);
  if (status === 'skipped') return { next: state, item: null, warning };
  const item = items.find((i) => i.teamId === releaseId && i.externalId === mapped.externalId) ?? null;
  return { next: { ...state, items }, item, warning };
}

/** Upsert the org's build catalog. Every field is the connector's; a build the
 *  payload no longer lists is kept (no tombstones), and `retired` absent means
 *  open — the contract says absence is never "retired". */
export function upsertBuilds(builds: readonly Build[], mapped: readonly MappedBuild[], result: SyncResult): Build[] {
  const out = builds.map((b) => ({ ...b }));
  for (const m of mapped) {
    const incoming: Build = {
      externalId: m.externalId,
      label: m.fields.label,
      freezeISO: m.fields.freezeISO ?? null,
      retired: m.fields.retired ?? false,
    };
    const existing = out.find((b) => b.externalId === m.externalId);
    if (!existing) {
      out.push(incoming);
      result.created++;
    } else if (JSON.stringify(existing) !== JSON.stringify(incoming)) {
      Object.assign(existing, incoming);
      result.updated++;
    } else {
      result.unchanged++;
    }
  }
  return out;
}

export function applyTeamSync(
  state: AppState,
  teamId: string,
  payload: TeamSyncPayload,
  writeableItemFields: string[] = [],
): { next: AppState; result: SyncResult } {
  const result: SyncResult = { created: 0, updated: 0, unchanged: 0, skipped: 0, warnings: [] };

  const planTeam = state.teams.find((t) => t.id === teamId);
  if (!planTeam) {
    result.warnings.push(`Team ${teamId} not found; nothing applied.`);
    return { next: state, result };
  }

  // --- 0. Team & members ---
  const team: Team = { ...planTeam };
  const memberByExt = new Map<string, string>(); // external member id -> local member id
  for (const m of team.members) if (m.externalId) memberByExt.set(m.externalId, m.id);

  // A freshly imported share stashes the sharer's non-contributing overrides here
  // (keyed by member externalId) because the members didn't exist at import time.
  // They seed a member's flag on first creation, then are cleared below.
  const memberOverrides = new Map(
    (team.pendingMemberOverrides ?? []).map((o) => [o.externalId, o.nonContributing] as const),
  );

  const mt = payload.team;
  const teamChanged = team.name !== mt.fields.name || team.externalId !== mt.externalId;
  team.name = mt.fields.name; // external wins on name; velocity stays app-owned
  team.externalId = mt.externalId;
  if (teamChanged) result.updated++;
  else result.unchanged++;

  const members: Member[] = team.members.map((m) => ({ ...m }));
  for (const mm of mt.members) {
    const existing = members.find((m) => m.externalId === mm.externalId);
    if (existing) {
      const changed = existing.name !== mm.fields.name;
      existing.name = mm.fields.name;
      // nonContributing is app-owned after creation; the connector's value is only
      // used as a seed hint when the member is first added (see else branch below).
      memberByExt.set(mm.externalId, existing.id);
      if (changed) result.updated++;
      else result.unchanged++;
    } else {
      const m: Member = {
        id: uid('m'),
        name: mm.fields.name,
        externalId: mm.externalId,
        // A shared override (either direction) wins over the connector's seed hint;
        // otherwise fall back to the connector value, then to contributing.
        nonContributing: memberOverrides.get(mm.externalId) ?? mm.fields.nonContributing ?? false,
      };
      members.push(m);
      memberByExt.set(mm.externalId, m.id);
      result.created++;
    }
  }
  team.members = members;
  // A one-shot import hint, consumed now that the members it names exist.
  delete team.pendingMemberOverrides;

  // --- 1. Builds (org-level) ---
  const builds = upsertBuilds(state.builds, payload.builds, result);

  // --- 2. Work streams: match by externalId, else create ---
  const workStreams: WorkStream[] = team.workStreams.map((ws) => ({ ...ws }));
  const wsByExt = new Map<string, string>(); // external id -> local workStreamId
  const knownBuilds = new Set(builds.map((b) => b.label));
  for (const m of payload.workStreams) {
    const targetBuild = m.fields.targetBuild ?? null;
    if (targetBuild !== null && !knownBuilds.has(targetBuild)) {
      // Kept as sent — the catalog may catch up — but it gives no deadline until then.
      result.warnings.push(`Work stream "${m.fields.name}" targets build ${targetBuild}, which is not in the build catalog.`);
    }
    const existing = workStreams.find((ws) => ws.externalId === m.externalId);
    if (existing) {
      const changed =
        existing.name !== m.fields.name ||
        existing.targetBuild !== targetBuild ||
        existing.externalUrl !== (m.fields.url ?? null) ||
        JSON.stringify(existing.attributes ?? {}) !== JSON.stringify(m.attributes ?? {});
      // External wins on name, target build, url and attributes; engineersRequired,
      // planningState, muted and the codeFreezeISO override stay app-owned.
      existing.name = m.fields.name;
      existing.targetBuild = targetBuild;
      existing.externalUrl = m.fields.url ?? null;
      existing.attributes = m.attributes ?? {};
      wsByExt.set(m.externalId, existing.id);
      if (changed) result.updated++;
      else result.unchanged++;
    } else {
      const ws: WorkStream = {
        id: uid('ws'),
        name: m.fields.name,
        externalId: m.externalId,
        engineersRequired: null,
        planningState: 'open',
        muted: false,
        targetBuild,
        externalUrl: m.fields.url ?? null,
        attributes: m.attributes ?? {},
      };
      workStreams.push(ws);
      wsByExt.set(m.externalId, ws.id);
      result.created++;
    }
  }

  // --- 3. Sprints: the connector owns the calendar ---
  const sprints: Sprint[] = team.sprints.map((s) => ({ ...s }));
  const sprintByExt = new Map<string, string>(); // external id -> local sprint id
  for (const s of sprints) if (s.externalId) sprintByExt.set(s.externalId, s.id);
  for (const m of payload.sprints) {
    const linked = sprints.find((s) => s.externalId === m.externalId);
    if (linked) {
      const changed = linked.name !== m.fields.name || linked.startISO !== m.fields.startISO || linked.endISO !== m.fields.endISO;
      linked.name = m.fields.name;
      linked.startISO = m.fields.startISO;
      linked.endISO = m.fields.endISO;
      if (changed) result.updated++;
      else result.unchanged++;
      continue;
    }
    const sp: Sprint = {
      id: uid('sp'),
      name: m.fields.name,
      startISO: m.fields.startISO,
      endISO: m.fields.endISO,
      daysOff: 0, // app-owned enrichment; adjusted separately, never overwritten by sync
      externalId: m.externalId,
      plannedVelocity: null, // app-owned baseline; stamped on start, never set by sync
      opening: null, // app-owned history, observed by the store; never set by sync
      closing: null,
    };
    sprints.push(sp);
    sprintByExt.set(m.externalId, sp.id);
    result.created++;
  }
  // Display order is calendar order.
  sprints.sort((a, b) => a.startISO.localeCompare(b.startISO));

  // --- 4. Items: resolve refs, then match by externalId or create ---
  const items: WorkItem[] = state.items.map((i) => ({ ...i }));
  const maps: ExtMaps = { wsByExt, sprintByExt, memberByExt };
  for (const m of payload.items) {
    const { status, warning } = upsertItem(items, m, teamId, maps, writeableItemFields);
    if (status === 'created') result.created++;
    else if (status === 'updated') result.updated++;
    else if (status === 'unchanged') result.unchanged++;
    else result.skipped++;
    if (warning) result.warnings.push(warning);
  }

  const next: Team = { ...team, workStreams, sprints };
  const teams = state.teams.map((t) => (t.id === teamId ? next : t));
  return { next: { ...state, teams, items, builds }, result };
}
