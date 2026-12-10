// Every mutation of the domain state, as one object hung off the store.
//
// Actions don't close over zustand. They take an {@link ActionContext} — read a
// snapshot, replace the whole state — which keeps this file independent of how
// the store is wired and lets it be exercised against a plain state object.
// CRUD entries are named for their effect; the non-obvious ones (move, revert,
// sync, push) carry their own docs.

import {
  SPRINT_LEN_DAYS,
  STATUSES,
  type AppState,
  type AttrValue,
  type ItemType,
  type Plan,
  type ReleaseConnector,
  type ReleaseEvent,
  type Roster,
  type Sprint,
  type Status,
  type Team,
  type WorkItem,
  type WorkStream,
} from '../types';
import { nowISO, todayISO, uid } from '../lib/dates';
import { seed } from '../lib/seed';
import { applyCreatedItem, applyTeamSync } from '../sync/applySync';
import { buildCreateRequest, buildPushChanges } from '../sync/push';
import { allWriteableLocalFields, canonicalBaseline, writeableLocalFieldsForItem } from '../lib/connectorFields';
import { SyncValidationError, supportsTeamSync, syncClient } from '../sync/client';
import type { SyncResult } from '../sync/schema';
import type { SharePayload } from '../lib/sharePlan';
import { planOf } from '../lib/plan';
import { adoptSeedChoice } from './storage';
import type { SeedChoice } from './seedChoice';

/** Result of a sync attempt, shaped so the UI can craft a precise toast. */
export type SyncOutcome =
  | { ok: true; result: SyncResult }
  | { ok: false; reason: 'no-connector' | 'error'; message: string };

/**
 * One item a push could not write.
 *
 * Carries the LOCAL item id, not just prose: the point of the whole structure is
 * that the UI can put the failure back on the item it belongs to — open it, mark
 * its fields — instead of printing the service's sentence in a toast and leaving
 * the user to work out which of their edits didn't land.
 */
export interface PushFailure {
  /** Local item id, so the UI can navigate to it. */
  itemId: string;
  key: string;
  subject: string;
  /** Creating the item vs. updating an existing one; the remedies differ. */
  kind: 'create' | 'update';
  message: string;
  /** Field-keyed detail where the connector attributed it; empty otherwise. */
  fieldErrors: { field: string; message: string }[];
}

/** What a push actually did. `failures` is the part that used to be lost: the old
 *  shape joined everything into one string, and a partial success reported `ok`
 *  with no mention of what failed. */
export interface PushSummary {
  /** Items written successfully (edits pushed + creates reconciled). */
  pushed: number;
  failures: PushFailure[];
}

/** Result of a push attempt. `ok: true` with a non-empty `failures` is the case
 *  callers most often get wrong — it means SOME of the push landed, and reporting
 *  it as a plain success is the bug this type exists to make hard. */
export type PushOutcome =
  | { ok: true; result: PushSummary }
  | { ok: false; reason: 'no-connector' | 'nothing-to-push' | 'error'; message: string; failures?: PushFailure[] };

/** A locally-assembled connector item to queue for creation. Carries LOCAL ref ids
 *  and canonical/vocabulary values; the external ids and wire `fields` are derived
 *  at push time (see push.ts `buildCreateRequest`), so edits made before the push
 *  are reflected. The create modal validates these client-side before queuing. */
export interface ConnectorItemDraft {
  itemType: ItemType;
  workStreamId: string | null;
  sprintId: string | null;
  assignedMemberId: string | null;
  subject: string;
  description: string;
  descriptionFormat: 'text' | 'html';
  status: Status;
  points: number | null;
  attributes: Record<string, AttrValue>;
}

/**
 * The `updatedISO` stamp for an edit, as a patch fragment to spread last.
 *
 * Only app-owned items get stamped. On a synced item the timestamps belong to the
 * connector (see {@link WorkItem.createdISO}), so an edit awaiting push leaves the
 * backend's modify time alone rather than showing a modification the backend hasn't
 * recorded. An explicit `updatedISO` in the patch — sync reconciliation — always wins.
 */
function touch(item: WorkItem, patch: Partial<WorkItem>): { updatedISO?: string } {
  if (item.externalId || 'updatedISO' in patch) return {};
  return { updatedISO: nowISO() };
}

/** How the actions reach the state they mutate. The store supplies this; a test
 *  can supply a plain object. */
export interface ActionContext {
  /** A shallow copy of the persisted data slice, safe to mutate in place. */
  snapshot(): AppState;
  /** Persist a whole new state and trigger a re-render. */
  replace(next: AppState): void;
}

/** All state mutations, grouped under `store.actions`. Each commits immutably,
 *  persists to localStorage, and triggers a re-render. */
export interface Actions {
  reset: () => void;
  /** Finish the move to team-owned plans with the user's pick of which release each
   *  team continues from (store/seedChoice.ts). No-op when nothing is awaiting a choice. */
  chooseSeeds: (choice: SeedChoice) => void;
  /** A team with a roster and an empty plan — no calendar, no connector. */
  createTeam: (input: { name: string; velocity: number | string; members: string[] }) => Team;
  updateTeam: (id: string, patch: Partial<Pick<Team, 'name' | 'velocity' | 'members'>>) => void;
  /** Remove a team, its plan and every item on it. */
  deleteTeam: (id: string) => void;
  /** A new team whose plan, roster and calendar all come from a connector on its
   *  first sync. The only way to start a plan: without a connector the app runs on
   *  demo data alone (docs/team-timeline.md). Returns the team's plan view. */
  connectTeam: (input: { name: string; connector: ReleaseConnector }) => Plan;
  /** Recreate a connected team from a decoded share payload: connector config +
   *  local metadata (events, sprints incl. days off). No work items/streams — those
   *  arrive on the recipient's first sync, as does the roster. */
  importSharedTeam: (payload: SharePayload) => Plan;
  /** Clear a team's plan — calendar, streams, events, connector and items — and keep
   *  its roster. What deleting a release from the home list now means. */
  deleteRelease: (id: string) => void;
  /** Sets/clears the release's code check-in deadline. null = defaults to the last
   *  sprint's endISO (see derive.effectiveCodeFreeze). */
  setCodeFreeze: (releaseId: string, codeFreezeISO: string | null) => void;
  /** Set (or clear) a connector release's background auto-sync cadence. `minutes`
   *  <= 0 or null turns it off. No-op for Local releases in practice (they never sync). */
  setAutoSync: (releaseId: string, minutes: number | null) => void;
  createWorkStream: (releaseId: string, name: string) => WorkStream | null;
  updateWorkStream: (releaseId: string, wsId: string, patch: Partial<Pick<WorkStream, 'name' | 'engineersRequired' | 'planningState' | 'codeFreezeISO' | 'muted'>>) => void;
  createEvent: (releaseId: string, input: { label: string; dateISO: string }) => void;
  updateEvent: (releaseId: string, eventId: string, patch: Partial<Pick<ReleaseEvent, 'label' | 'dateISO'>>) => void;
  deleteEvent: (releaseId: string, eventId: string) => void;
  updateSprint: (releaseId: string, sprintId: string, patch: Partial<Sprint>) => void;
  createItem: (
    releaseId: string,
    input: { workStreamId: string | null; sprintId: string | null; subject: string; description?: string; status?: Status; points?: number | null; assignedMemberId?: string | null; itemType?: ItemType | null },
  ) => WorkItem | null;
  updateItem: (id: string, patch: Partial<WorkItem>) => void;
  /** Move an item to another sprint (e.g. via drag-and-drop). For synced items, marks or clears the 'sprint' dirty flag relative to the synced baseline so the move is pushable. */
  moveItemToSprint: (id: string, sprintId: string | null) => void;
  /** Discard an item's pending push: restore its dirty writeable fields to the last synced value. No-op without a synced baseline. */
  revertItem: (id: string) => void;
  /** Queue a work item for creation on a connector release: builds a local
   *  `pendingCreate` item shown immediately on the board and sent to the external
   *  system on the next Push (not on save). Returns the queued item, or null for
   *  Local releases / missing release. */
  createConnectorItem: (releaseId: string, draft: ConnectorItemDraft) => WorkItem | null;
  /** Discard a queued (`pendingCreate`) item before it's pushed — the create-side
   *  counterpart to {@link revertItem}. No-op for already-created or non-pending items. */
  discardPendingCreate: (id: string) => void;
  /** Drop an item from local state and nothing else.
   *
   *  Not a delete: the external system is never told, because the sync contract has
   *  no delete and inventing one here would push a destructive edit the user did not
   *  ask for. This is the escape hatch for an item the connector has stopped
   *  returning — a narrowed pull query, a moved ticket — which would otherwise sit in
   *  the release forever, counting toward points and capacity, with no way to remove
   *  it short of deleting the whole release.
   *
   *  Deliberately keeps no tombstone. If a later sync returns the item again it comes
   *  back as an ordinary item, which is the honest outcome: the connector says it
   *  belongs here, and suppressing it would be the app overriding its own source of
   *  truth from a one-off click. */
  forgetItem: (id: string) => void;
  /** Pull from this release's connector and upsert the result. No-op for Local releases. */
  syncRelease: (releaseId: string) => Promise<SyncOutcome>;
  /** Push locally-dirty writeable fields back to the external system. */
  pushRelease: (releaseId: string) => Promise<PushOutcome>;
}

/** The plan fields of a team with nothing planned yet: no calendar, no streams, no
 *  connector. Spread over a roster to make a team, or over a team to clear it. */
const emptyPlan = {
  workStreams: [],
  events: [],
  sprints: [],
  codeFreezeISO: null,
  connector: null,
  sync: null,
  autoSyncMinutes: null,
  sprintLengthDays: SPRINT_LEN_DAYS,
  catalog: null,
  pendingMemberOverrides: undefined,
} satisfies Omit<Team, keyof Roster>;

/** Build the action set against a state context. Called once by the store. */
export function createActions(ctx: ActionContext): Actions {
  // Commit a mutated-in-place data slice: persist + trigger a re-render.
  const commit = (mutate: (data: AppState) => void) => {
    const data = ctx.snapshot();
    mutate(data);
    ctx.replace(data);
  };

  // A team's plan, as the release view the rest of this file was written against.
  const release = (id: string): Plan | undefined => {
    const team = ctx.snapshot().teams.find((t) => t.id === id);
    return team && planOf(team);
  };

  return {
    reset: () => {
      ctx.replace(seed());
    },

    chooseSeeds: (choice) => {
      const data = ctx.snapshot();
      if (!data.awaitingSeed) return;
      ctx.replace(adoptSeedChoice(data, choice));
    },

    createTeam: ({ name, velocity, members }) => {
      const t: Team = {
        ...emptyPlan,
        id: uid('team'),
        name: name || 'Untitled team',
        velocity: Number(velocity) || 0,
        externalId: null,
        members: (members || []).filter((m) => m.trim()).map((m) => ({ id: uid('m'), name: m.trim(), externalId: null, nonContributing: false })),
      };
      commit((d) => { d.teams = [...d.teams, t]; });
      return t;
    },

    updateTeam: (id, patch) => {
      commit((d) => {
        d.teams = d.teams.map((t) => (t.id === id ? { ...t, ...patch } : t));
      });
    },

    deleteTeam: (id) => {
      commit((d) => {
        d.teams = d.teams.filter((t) => t.id !== id);
        // The team owned its plan, so its items go with it.
        d.items = d.items.filter((i) => i.teamId !== id);
      });
    },

    connectTeam: ({ name, connector }) => {
      const t: Team = {
        ...emptyPlan,
        id: uid('team'),
        name: name || 'Untitled team',
        velocity: 0,
        members: [],
        externalId: null,
        // The calendar, streams and roster all arrive on the first sync.
        connector,
      };
      commit((d) => { d.teams = [...d.teams, t]; });
      return planOf(t);
    },

    importSharedTeam: (payload) => {
      const t: Team = {
        ...emptyPlan,
        id: uid('team'),
        name: payload.name || 'Untitled team',
        velocity: 0,
        // The roster arrives with the first sync.
        members: [],
        // Known from the share (v4), so a second copy of the same link finds this
        // team before its first sync has set it (findSharedTeam).
        externalId: payload.externalId ?? null,
        // Seed work streams from the share so that engineersRequired (app-owned
        // local metadata) survives the first sync: applySync matches by externalId
        // and preserves app-owned fields on existing streams rather than resetting
        // them to null. Only streams with an externalId can be reattached.
        workStreams: (payload.workStreams ?? [])
          .filter((ws) => ws.externalId !== null)
          .map((ws) => ({
            id: uid('ws'),
            name: '',
            externalId: ws.externalId,
            engineersRequired: ws.engineersRequired ?? null,
            planningState: 'open',
            muted: ws.muted ?? false,
            targetBuild: null,
            build: null,
            externalUrl: null,
            attributes: {},
          })),
        events: payload.events.map((e) => ({
          id: uid('ev'),
          label: e.label || 'Event',
          dateISO: e.dateISO,
          externalId: e.externalId ?? null,
        })),
        // Carry sprints (with externalId) so days off reattach on the first sync,
        // which matches sprints by externalId and preserves the app-owned daysOff.
        sprints: payload.sprints.map((s) => ({
          id: uid('sp'),
          name: s.name,
          startISO: s.startISO,
          endISO: s.endISO,
          daysOff: s.daysOff || 0,
          externalId: s.externalId ?? null,
          plannedVelocity: null,
          opening: null,
          closing: null,
        })),
        connector: payload.connector,
        // Stash the sharer's non-contributing overrides until the first sync creates
        // the members. applySync consumes + clears.
        ...(payload.members?.length ? { pendingMemberOverrides: payload.members } : {}),
      };
      commit((d) => { d.teams = [...d.teams, t]; });
      return planOf(t);
    },

    deleteRelease: (id) => {
      commit((d) => {
        d.teams = d.teams.map((t) => (t.id === id ? { ...t, ...emptyPlan } : t));
        d.items = d.items.filter((i) => i.teamId !== id);
      });
    },

    setCodeFreeze: (releaseId, codeFreezeISO) => {
      commit((d) => {
        d.teams = d.teams.map((r) => (r.id === releaseId ? { ...r, codeFreezeISO } : r));
      });
    },

    setAutoSync: (releaseId, minutes) => {
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId ? { ...r, autoSyncMinutes: minutes && minutes > 0 ? minutes : null } : r,
        );
      });
    },

    createWorkStream: (releaseId, name) => {
      if (!release(releaseId)) return null;
      const ws: WorkStream = { id: uid('ws'), name: name || 'Untitled stream', externalId: null, engineersRequired: null, planningState: 'open', muted: false, targetBuild: null, externalUrl: null, attributes: {} };
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId ? { ...r, workStreams: [...r.workStreams, ws] } : r,
        );
      });
      return ws;
    },

    updateWorkStream: (releaseId, wsId, patch) => {
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId
            ? { ...r, workStreams: r.workStreams.map((ws) => (ws.id === wsId ? { ...ws, ...patch } : ws)) }
            : r,
        );
      });
    },

    createEvent: (releaseId, { label, dateISO }) => {
      if (!release(releaseId)) return;
      const ev = { id: uid('ev'), label: label || 'Event', dateISO: dateISO || todayISO(), externalId: null };
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId ? { ...r, events: [...r.events, ev] } : r,
        );
      });
    },

    updateEvent: (releaseId, eventId, patch) => {
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId
            ? { ...r, events: r.events.map((e) => (e.id === eventId ? { ...e, ...patch } : e)) }
            : r,
        );
      });
    },

    deleteEvent: (releaseId, eventId) => {
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId ? { ...r, events: r.events.filter((e) => e.id !== eventId) } : r,
        );
      });
    },

    updateSprint: (releaseId, sprintId, patch) => {
      commit((d) => {
        d.teams = d.teams.map((r) =>
          r.id === releaseId
            ? { ...r, sprints: r.sprints.map((s) => (s.id === sprintId ? { ...s, ...patch } : s)) }
            : r,
        );
      });
    },

    createItem: (releaseId, { workStreamId, sprintId, subject, description, status, points, assignedMemberId, itemType }) => {
      const r = release(releaseId);
      if (!r) return null;
      const prefix = (r.name.match(/[A-Za-z]/g) || ['I']).slice(0, 3).join('').toUpperCase();
      const count = ctx.snapshot().items.filter((i) => i.teamId === releaseId).length;
      const it: WorkItem = {
        id: uid('it'),
        teamId: releaseId,
        workStreamId,
        sprintId,
        key: `${prefix}-${100 + count}`,
        subject: subject || 'Untitled item',
        description: description || '',
        descriptionFormat: 'html', // new local items use the rich-text editor
        status: status || 'Not Started',
        points: points ?? null,
        externalId: null,
        assignedMemberId: assignedMemberId ?? null,
        build: null,
        externalUrl: null,
        dirtyFields: [],
        syncedValues: null,
        itemType: itemType ?? null,
        statusNative: null,
        attributes: {},
        createdISO: nowISO(),
        createdBy: null,
        blockedSinceISO: null,
        updatedISO: nowISO(),
      };
      commit((d) => { d.items = [...d.items, it]; });
      return it;
    },

    updateItem: (id, patch) => {
      commit((d) => {
        d.items = d.items.map((i) => (i.id === id ? { ...i, ...patch, ...touch(i, patch) } : i));
      });
    },

    moveItemToSprint: (id, sprintId) => {
      commit((d) => {
        d.items = d.items.map((i) => {
          if (i.id !== id || i.sprintId === sprintId) return i;
          const next: WorkItem = { ...i, sprintId, ...touch(i, {}) };
          // Synced items track the sprint change for push-back, measured against the
          // synced baseline — moving back to the synced sprint clears the dirty flag.
          if (i.externalId && i.syncedValues && 'sprint' in i.syncedValues) {
            const sprintDirty = sprintId !== i.syncedValues.sprint;
            const has = i.dirtyFields.includes('sprint');
            if (sprintDirty && !has) next.dirtyFields = [...i.dirtyFields, 'sprint'];
            else if (!sprintDirty && has) next.dirtyFields = i.dirtyFields.filter((f) => f !== 'sprint');
          }
          return next;
        });
      });
    },

    revertItem: (id) => {
      commit((d) => {
        d.items = d.items.map((i) => {
          if (i.id !== id || !i.syncedValues || i.dirtyFields.length === 0) return i;
          // Fields with no baseline keep their local value, so they must also keep
          // their dirty mark: clearing the list wholesale left the edit in place but
          // invisible — unpushable, and gone from the review modal. Only what was
          // actually restored stops being dirty.
          const unreverted: string[] = [];
          const next: WorkItem = { ...i, dirtyFields: unreverted };
          for (const f of i.dirtyFields) {
            if (!(f in i.syncedValues)) {
              unreverted.push(f);
              continue;
            }
            if (f === 'points') next.points = (i.syncedValues.points as number | null) ?? null;
            else if (f === 'sprint') next.sprintId = (i.syncedValues.sprint as string | null) ?? null;
            else if (f === 'status') {
              // Baseline holds the native status id (or a bare category when the
              // connector has no vocabulary). Resolve through the release's
              // vocabulary snapshot to restore both the category and the label.
              const v = i.syncedValues.status;
              const vocab = d.teams.find((t) => t.id === i.teamId)?.catalog?.statuses ?? [];
              const def = vocab.find((sd) => sd.id === v);
              if (def) {
                next.status = def.category;
                next.statusNative = { id: def.id, label: def.label };
              } else if (typeof v === 'string' && (STATUSES as readonly string[]).includes(v)) {
                next.status = v as Status;
                next.statusNative = null;
              } else {
                // A baseline the vocabulary can no longer resolve restores nothing,
                // so it stays dirty for the same reason a missing one does.
                unreverted.push(f);
              }
            } else next.attributes = { ...next.attributes, [f]: i.syncedValues[f] };
          }
          return next;
        });
      });
    },

    createConnectorItem: (releaseId, draft) => {
      const r = release(releaseId);
      if (!r || !r.connector) return null;
      // Local-only: a pendingCreate placeholder shown at once and sent on the next
      // Push. externalId/key are assigned at reconcile time; until then the key is a
      // provisional local ref so the board and push preview have something to show.
      const prefix = (r.name.match(/[A-Za-z]/g) || ['I']).slice(0, 3).join('').toUpperCase();
      const count = ctx.snapshot().items.filter((i) => i.teamId === releaseId).length;
      const it: WorkItem = {
        id: uid('it'),
        teamId: releaseId,
        workStreamId: draft.workStreamId,
        sprintId: draft.sprintId,
        key: `${prefix}-new-${count + 1}`,
        subject: draft.subject || 'Untitled item',
        description: draft.description || '',
        descriptionFormat: draft.descriptionFormat,
        status: draft.status,
        points: draft.points ?? null,
        externalId: null,
        assignedMemberId: draft.assignedMemberId ?? null,
        build: null,
        externalUrl: null,
        dirtyFields: [],
        syncedValues: null,
        itemType: draft.itemType,
        statusNative: null,
        attributes: draft.attributes,
        // App-owned while queued; the backend's own stamps replace these when the
        // push reconciles the created item.
        createdISO: nowISO(),
        createdBy: null,
        blockedSinceISO: null,
        updatedISO: nowISO(),
        pendingCreate: true,
      };
      commit((d) => { d.items = [...d.items, it]; });
      return it;
    },

    discardPendingCreate: (id) => {
      commit((d) => { d.items = d.items.filter((i) => !(i.id === id && i.pendingCreate)); });
    },

    forgetItem: (id) => {
      commit((d) => { d.items = d.items.filter((i) => i.id !== id); });
    },

    syncRelease: async (releaseId) => {
      const r = release(releaseId);
      if (!r) return { ok: false, reason: 'error', message: 'Release not found' };
      if (!r.connector) return { ok: false, reason: 'no-connector', message: 'Release is not connected' };

      const stamp = () => new Date().toISOString();
      try {
        // Fetch the connector's writeable field list so dirty-aware pull knows what to preserve.
        const connectors = await syncClient.listConnectors();
        const meta = connectors.find((c) => c.type === r.connector!.type);
        // Team sync is the only pull since schema v35. A service that predates it
        // (contract < 0.23.0) has no /teams/sync; say so plainly rather than fall
        // back to the release-scoped pull, which can't supply builds or targets.
        if (!supportsTeamSync(meta)) {
          throw new Error(
            meta
              ? `The ${meta.label} connector doesn't support team sync. Update the sync service.`
              : `No "${r.connector.type}" connector is available from the sync service.`,
          );
        }
        const writeableItemFields = [...allWriteableLocalFields(meta?.itemTypes)];

        const payload = await syncClient.syncTeam(r.connector);
        // Sprints underway in the synced data are stamped by the store as this is
        // written (store.ts `replace`), like every other write.
        const { next, result } = applyTeamSync(ctx.snapshot(), releaseId, payload, writeableItemFields);
        const at = stamp();
        next.meta = { ...next.meta, lastSyncISO: at };
        next.teams = next.teams.map((rel) =>
          rel.id === releaseId
            ? {
                ...rel,
                sync: { lastISO: at, state: 'ok' as const, message: `${result.created} new, ${result.updated} updated` },
                // Snapshot the vocabulary the items were just interpreted under, so
                // attributes + native statuses stay renderable offline and across
                // catalog changes.
                catalog: meta
                  ? {
                      itemTypes: meta.itemTypes ?? [],
                      statuses: meta.statuses ?? [],
                      workStreamFields: meta.workStreamFields ?? [],
                    }
                  : null,
              }
            : rel,
        );
        ctx.replace(next);
        window.dispatchEvent(new CustomEvent('release-tracker:sync', { detail: { snapshot: next } }));
        return { ok: true, result };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        commit((d) => {
          d.teams = d.teams.map((rel) =>
            rel.id === releaseId ? { ...rel, sync: { lastISO: stamp(), state: 'error', message } } : rel,
          );
        });
        return { ok: false, reason: 'error', message };
      }
    },

    pushRelease: async (releaseId) => {
      const r = release(releaseId);
      if (!r) return { ok: false, reason: 'error', message: 'Release not found' };
      if (!r.connector) return { ok: false, reason: 'no-connector', message: 'Release is not connected' };
      const connector = r.connector;

      const stamp = () => new Date().toISOString();
      const at = stamp();
      const failures: PushFailure[] = [];

      /** Record a failure on the item itself, so it survives the toast and a reload. */
      const recordFailure = (f: PushFailure) => {
        failures.push(f);
        commit((d) => {
          d.items = d.items.map((i) =>
            i.id === f.itemId
              ? { ...i, lastPushError: { atISO: at, message: f.message, fieldErrors: f.fieldErrors, kind: f.kind } }
              : i,
          );
        });
      };

      try {
        const connectors = await syncClient.listConnectors();
        const meta = connectors.find((c) => c.type === connector.type);
        const members = ctx.snapshot().teams.find((t) => t.id === releaseId)?.members ?? [];
        const refs = { sprints: r.sprints, workStreams: r.workStreams, members };

        // The push queue has two kinds of work: edits to already-synced items, and
        // items created locally but not yet sent (pendingCreate).
        const allItems = ctx.snapshot().items;
        const dirtyItems = allItems.filter((i) => i.teamId === releaseId && i.externalId !== null && i.dirtyFields.length > 0);
        const pendingItems = allItems.filter((i) => i.teamId === releaseId && i.pendingCreate);
        const changes = buildPushChanges(dirtyItems, refs, meta?.itemTypes);

        if (changes.length === 0 && pendingItems.length === 0) {
          return { ok: false, reason: 'nothing-to-push', message: 'No pending changes to push' };
        }

        // 1) Edits — one batched push. Only the items the service actually wrote are
        // cleared: this used to clear dirtyFields for every item in the batch, so a
        // partial failure marked unlanded edits clean and the user lost them with no
        // way to tell. Attributing errors by externalId is what makes the correct
        // behaviour expressible at all.
        let pushed = 0;
        if (changes.length > 0) {
          const result = await syncClient.push(connector, changes);
          pushed = result.pushed;
          const failedById = new Map(result.errors.map((e) => [e.externalId, e]));
          for (const it of dirtyItems) {
            const err = it.externalId ? failedById.get(it.externalId) : undefined;
            if (!err) continue;
            recordFailure({
              itemId: it.id,
              key: it.key,
              subject: it.subject,
              kind: 'update',
              message: err.message,
              fieldErrors: err.fieldErrors ?? [],
            });
          }
          const wroteExternalIds = new Set(
            changes.map((c) => c.externalId).filter((extId) => !failedById.has(extId)),
          );
          commit((d) => {
            d.items = d.items.map((i) => {
              if (!(i.teamId === releaseId && i.externalId && wroteExternalIds.has(i.externalId))) return i;
              const baseline = canonicalBaseline(i, writeableLocalFieldsForItem(i, meta?.itemTypes), i.attributes);
              // A success clears any failure recorded on a previous attempt — the
              // error is a state, and this is the state ending.
              return { ...i, dirtyFields: [], syncedValues: baseline, lastPushError: null };
            });
          });
        }

        // 2) Queued creates — send each, then swap the placeholder for the reconciled
        // synced item (matched by the assigned externalId). A failed create leaves its
        // placeholder queued so nothing is lost.
        const writeableItemFields = [...allWriteableLocalFields(meta?.itemTypes)];
        let created = 0;
        for (const p of pendingItems) {
          try {
            const mapped = await syncClient.createItem(connector, buildCreateRequest(p, refs, meta?.itemTypes));
            const base = ctx.snapshot();
            const withoutPlaceholder = { ...base, items: base.items.filter((i) => i.id !== p.id) };
            const { next, item, warning } = applyCreatedItem(withoutPlaceholder, releaseId, mapped, writeableItemFields);
            if (!item) {
              // placeholder stays (base still holds it) — don't drop the queued create
              recordFailure({
                itemId: p.id, key: p.key, subject: p.subject, kind: 'create',
                message: warning ?? `Could not place created item ${p.key}`,
                fieldErrors: [],
              });
              continue;
            }
            ctx.replace(next);
            created++;
          } catch (e) {
            // The 422 path: the service attributed the rejection to specific fields,
            // and that attribution is the useful part. Flattening it into a string —
            // which is what this did — threw away the only thing that tells the user
            // which input to fix.
            recordFailure({
              itemId: p.id, key: p.key, subject: p.subject, kind: 'create',
              message: e instanceof Error ? e.message : String(e),
              fieldErrors: e instanceof SyncValidationError ? e.fieldErrors : [],
            });
          }
        }

        const parts: string[] = [];
        if (pushed > 0) parts.push(`${pushed} change${pushed !== 1 ? 's' : ''} pushed`);
        if (created > 0) parts.push(`${created} created`);
        const summary = parts.join(', ') || 'Nothing pushed';
        commit((d) => {
          d.teams = d.teams.map((rel) =>
            rel.id === releaseId
              ? {
                  ...rel,
                  sync: {
                    lastISO: at,
                    state: failures.length ? ('error' as const) : ('ok' as const),
                    message: failures.length
                      ? `${summary || 'Nothing pushed'} \u00b7 ${failures.length} failed`
                      : summary,
                  },
                }
              : rel,
          );
        });

        // Nothing landed at all → an outright failure. Anything landed → ok, but the
        // failures ride along: a caller that ignores them is the bug this shape is
        // meant to make obvious.
        if (failures.length > 0 && pushed === 0 && created === 0) {
          return { ok: false, reason: 'error', message: failures[0].message, failures };
        }
        return { ok: true, result: { pushed: pushed + created, failures } };
      } catch (e) {
        // The batch itself failed (transport, a 4xx on the whole request) — no item
        // can be blamed, so nothing is recorded against one.
        const message = e instanceof Error ? e.message : String(e);
        commit((d) => {
          d.teams = d.teams.map((rel) =>
            rel.id === releaseId ? { ...rel, sync: { lastISO: stamp(), state: 'error', message } } : rel,
          );
        });
        return { ok: false, reason: 'error', message, failures };
      }
    },
  };
}
