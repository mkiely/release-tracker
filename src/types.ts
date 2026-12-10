// Domain types. These are the persisted shapes — a change here needs a matching
// migration step in store/migrate.ts and a SCHEMA_VERSION bump.

import type { ConnectorItemType, FieldSpec, StatusDef } from './sync/schema';
import type { BuildDeadline } from './lib/buildDeadline';

export const STATUSES = ['Not Started', 'In Progress', 'Under Review', 'Blocked', 'Complete'] as const;
export type Status = (typeof STATUSES)[number];

/** A connector-vocabulary attribute value (scalars only; mirrors the wire AttributeBag). */
export type AttrValue = string | number | boolean | null;

// Reference value: working days in a standard 2-week sprint. No longer used in
// derivations — capacity now uses workdaysInRange() over a sprint's actual range
// to support variable-length (connector) sprints. Kept for documentation.
export const WORKDAYS = 10;
export const SPRINT_LEN_DAYS = 14;
export const DEFAULT_SPRINT_COUNT = 8;
export const SCHEMA_VERSION = 37;

/** Sync-time snapshot of a connector's vocabulary: its item-type catalog, its
 *  status vocabulary (native workflow states mapped to canonical categories),
 *  and its work-stream field catalog (describes MappedWorkStream.attributes).
 *  Stored on the release so synced data stays interpretable offline. */
export interface ReleaseCatalog {
  itemTypes: ConnectorItemType[];
  statuses: StatusDef[];
  workStreamFields: FieldSpec[];
}

/** A person on a team. Members supply the per-sprint capacity (person-days). */
export interface Member {
  id: string;
  name: string;
  externalId: string | null;
  /** When true, excluded from capacity calculations (e.g. EMs, PMs who don't contribute velocity). */
  nonContributing: boolean;
}

/** Work item type. For connector releases, supplied by the connector and read-only.
 *  For local releases, chosen from LOCAL_ITEM_TYPES and editable. */
export interface ItemType {
  /** Connector-assigned type ID; null for locally-set types. */
  id: string | null;
  /** Display label. */
  label: string;
}

/** Predefined type choices for local (non-connector) work items. */
export const LOCAL_ITEM_TYPES = ['Bug', 'User Story', 'Investigation'] as const;
export type LocalItemType = (typeof LOCAL_ITEM_TYPES)[number];

/** A team's identity and roster. `velocity` is points completed at full capacity;
 *  it scales down per sprint by the capacity fraction (see derive.sprintVel).
 *
 *  This was the whole of `Team` through schema v33, when releases owned the plan.
 *  It survives as its own type because v33 data (and the seed-choice screen that
 *  reads it) still has teams of exactly this shape. */
export interface Roster {
  id: string;
  name: string;
  velocity: number;
  members: Member[];
  externalId: string | null;
}

/**
 * A delivery team and its plan: one continuing sprint calendar and the work
 * streams the team owns, with no release boundary (docs/team-timeline.md).
 *
 * Through schema v33 a {@link Release} owned these fields and a team could have
 * several releases, each with its own copy of the same streams. Since v34 the
 * team owns them once, so a stream that runs past a release keeps its history.
 * The plan fields keep the names they had on Release, which is what lets the
 * {@link Release} view (store/selectors `planOf`) be assembled from a team.
 */
export interface Team extends Roster {
  workStreams: WorkStream[];
  events: ReleaseEvent[];
  sprints: Sprint[];
  connector: ReleaseConnector | null;
  sync: SyncStatus | null;
  /** Auto-sync cadence in minutes while the team's plan is open. null/absent = no
   *  auto-sync. App-owned; ignored when there is no connector. */
  autoSyncMinutes?: number | null;
  /** Nominal calendar length of a sprint, in days. Demo teams' calendars are built
   *  from it; a connector's sprints arrive with their own dates and may vary. */
  sprintLengthDays: number;
  /** Snapshot of the connector's vocabulary, taken at each sync (see ReleaseCatalog).
   *  null/absent = never synced. */
  catalog?: ReleaseCatalog | null;
  /** Transient reattach hint from an imported share link: the sharer's app-owned
   *  `nonContributing` flags, keyed by member `externalId`, parked until the first
   *  sync creates the members. Consumed and cleared by that sync. */
  pendingMemberOverrides?: MemberOverride[];
}

/** One build in the organization's catalog: a labelled check-in deadline that work
 *  streams aim at (WorkStream.targetBuild) and items land in (WorkItem.build).
 *  Connector-owned and shared by every team; the app never edits a build. Upserted
 *  by externalId on each team sync. */
export interface Build {
  externalId: string | null;
  label: string;
  /** When check-ins are due. null = the backend hasn't dated it yet. */
  freezeISO: string | null;
  /** True once the build takes no more check-ins. */
  retired: boolean;
}

/** A work stream's planning posture — see WorkStream.planningState. */
export type PlanningState = 'open' | 'deferred' | 'complete';

export interface WorkStream {
  id: string;
  name: string;
  externalId: string | null;
  /** App-owned enrichment: engineers the stream needs to progress. Drives the
   *  capacity-fit health forecast. Survives connector sync (sync only owns name).
   *  null = not yet configured. */
  engineersRequired: number | null;
  /** App-owned enrichment: the stream's planning posture, driving how the
   *  planning-runway signal reads (see derive.streamRunway):
   *  - `'open'` (default) — planning is in progress; unclaimed reserved capacity flags
   *    as under-planned and can raise the proactive-creation alarm.
   *  - `'deferred'` — tickets intentionally not written yet (e.g. research pending):
   *    silences the alarm only; the stream still reads un-judgeable/under-planned,
   *    never green (the "we know, later" mute).
   *  - `'complete'` — scope is fully defined; the created work IS the whole scope, so
   *    under-planned/alarm are suppressed. Leftover reserved capacity is reinterpreted
   *    as OVER-reservation (engineers held beyond defined scope — see the over-reserved
   *    verdict + release-level rebalancing roll-up).
   *  Survives connector sync (sync only owns name). */
  planningState: PlanningState;
  /**
   * App-owned: this stream is informational only — it exists in the connector for
   * reporting, but is not work this team plans or delivers (a vestigial epic, a
   * roll-up someone else owns). A muted stream is still pulled, still visible and
   * still browsable; what it stops doing is *counting*. It leaves every export and
   * summary, and it leaves the release-level capacity maths entirely — its engineer
   * reservation is not contended for, and its points are not scope. Excluding only
   * the reservation would still let an abandoned stream move `overCommitted`.
   *
   * Distinct from `planningState: 'deferred'`, which this field is easy to confuse
   * with and is nearly its opposite: deferred says "this is real work we haven't
   * written tickets for yet, stop nagging"; muted says "this is not our work at all,
   * stop counting it". Deferred streams stay in every total.
   *
   * Survives connector sync (sync only owns name). Defaults false.
   */
  muted: boolean;
  /** Connector-owned: label of the build this stream is aiming at (a Build.label),
   *  the plan its deadline comes from (lib/buildDeadline.ts). A target, not a
   *  container: a stream stays on the team's plan until its work is complete,
   *  whatever its target. null = no declared target. Set by team sync (external
   *  wins); distinct from WorkItem.build, which is where work actually landed. */
  targetBuild: string | null;
  /** Connector-owned deep link: absolute URL to this work stream (epic) in the
   *  external system, opened in a new tab. Set by sync (external wins), null for
   *  locally-created streams or when the backend exposes no addressable page. */
  externalUrl: string | null;
  /** Connector vocabulary values keyed by FieldSpec.key (see WorkItem.attributes).
   *  Absence means none. Connector-owned: external wins on sync. */
  attributes?: Record<string, AttrValue>;
  /** App-owned enrichment: this stream's own deadline, overriding its target build's
   *  freeze (e.g. an infra stream that must lock down ahead of feature streams).
   *  null/unset = its build's freeze, else the plan's calendar end. Survives connector
   *  sync. See derive.effectiveStreamCodeFreeze. */
  codeFreezeISO?: string | null;
}

/** How much an event matters to the team. Drives the chip's tone only; nothing
 *  derives from it. `normal` is the default and the plain chip. */
export type EventImportance = 'low' | 'normal' | 'high';

/** A milestone on the team's calendar. Always whole days: `startISO` and `endISO`
 *  are inclusive, and equal for a one-day event (the default). Rendered on every
 *  sprint row the span overlaps. App-owned: no connector supplies events. */
export interface ReleaseEvent {
  id: string;
  label: string;
  startISO: string;
  endISO: string;
  importance: EventImportance;
  externalId: string | null;
}

/** One sprint in a release. `daysOff` is person-days lost (holidays, PTO) and
 *  reduces the sprint's effective capacity. Dates are inclusive ISO (YYYY-MM-DD). */
export interface Sprint {
  id: string;
  name: string;
  startISO: string;
  endISO: string;
  daysOff: number;
  externalId: string | null;
  /** Point-in-time planned-velocity baseline, in points (the fully-computed
   *  capacity-adjusted `sprintVel` captured when the sprint started). App-owned,
   *  survives connector sync. null = not yet frozen → planned velocity derives
   *  live from the current team velocity (future sprints). Once a sprint's window
   *  begins it is stamped (see stampStartedSprints) and becomes immutable, so
   *  later edits to `team.velocity` can never retroactively rewrite a started
   *  sprint's commitment — the foundation that makes attainment history stable
   *  and the velocity "Apply" action safe. See docs/metrics.md. */
  plannedVelocity: number | null;
  /**
   * Point-in-time history: what the sprint held when it began, and the last thing
   * seen in it before it ended. App-owned, survives connector sync, never set by
   * the connector. See store/migrate.ts `stampSprintReadings` and
   * docs/capacity-history.md.
   *
   * Everything else in the app derives from current state, so a release's past
   * reads as though today's plan had always been the plan. These two readings are
   * the only record of what was actually so, which is why they are taken by
   * observation and never reconstructed: an item has no completion timestamp, so a
   * reading stamped after the fact would file today's numbers under a past sprint.
   *
   * - `opening` is the commitment: taken on the first day the app sees the sprint
   *   underway, and refreshed through the rest of that day (sprint planning often
   *   happens on it), then fixed.
   * - `closing` is refreshed on every observation while the sprint is underway and
   *   stops moving when the sprint ends. Taking it at the end instead would read
   *   the sprint after the connector has already rolled its unfinished work forward.
   *
   * null = never observed. A sprint nobody opened the app during stays null in
   * both, an honest gap. Whether a reading is late or stale is not stored: it is
   * the distance between `dateISO` and the sprint's own dates.
   */
  opening: SprintReading | null;
  closing: SprintReading | null;
}

/** One observation of a sprint, and of the release around it on that day. */
export interface SprintReading {
  /** The local day the reading was taken (YYYY-MM-DD, like every other sprint date). */
  dateISO: string;
  /** Contributing engineers on the roster that day. */
  contributingCount: number;
  /** The items assigned to this sprint that day. Key and points are copied rather
   *  than looked up, so a reading stays legible after its item is forgotten or
   *  re-pointed. */
  items: SprintReadingItem[];
  /** Release-wide scope per work stream that day, every stream included (muted ones
   *  too — derivations decide what counts, as they do over live data). One entry
   *  with `workStreamId: null` holds the items with no stream, when there are any. */
  streams: SprintReadingStream[];
}

export interface SprintReadingItem {
  id: string;
  key: string;
  points: number | null;
  workStreamId: string | null;
  status: Status;
}

export interface SprintReadingStream {
  workStreamId: string | null;
  /** All points in the stream, complete or not. Null points contribute 0. */
  scopePts: number;
  /** Points not yet Complete. */
  remainingPts: number;
  /** The stream's reservation that day; null when unset (and always for the
   *  no-stream entry). */
  engineersRequired: number | null;
  /** The stream's planning posture that day — what tells new tickets apart from new
   *  scope: points written while a stream is 'open' or 'deferred' are planning, points
   *  that appear after it was 'complete' are growth (see sprintHistory.scopeChange).
   *  Absent on the no-stream entry, and on readings taken before it was recorded;
   *  both read as "not declared complete", the cautious reading. */
  planningState?: PlanningState;
}

/** Connector type id, e.g. 'acme'. The set is defined by the local sync service. */
export type ConnectorType = string;

/**
 * A release's binding to an external system. Held on the release so sync knows
 * what to pull. `config` carries only non-secret routing params (which
 * project/board/version) — credentials live in the sync service, never here.
 * A "Local" release has `connector === null` and never syncs.
 */
export interface ReleaseConnector {
  type: ConnectorType;
  config: Record<string, string>;
}

/** Per-release sync state, surfaced in the UI (badge + toast). */
export interface SyncStatus {
  lastISO: string | null;
  state: 'idle' | 'ok' | 'error';
  message: string | null;
}

/**
 * A team's plan as the screens and derivations read it: the {@link Team} (its
 * calendar, streams, events, connector and roster) plus what depends on the org's
 * build catalog and today's date, resolved once (lib/plan.ts `planOf`). Never
 * stored; the store memoises one per team (store/selectors `selPlan`).
 */
export type Plan = Team & {
  /** Each stream's deadline from its target build, keyed by stream id; a stream with
   *  none is absent. Resolved from the build catalog, so derivations needn't take it. */
  buildDeadlines?: Readonly<Record<string, BuildDeadline>>;
  /** Where the calendar ends for deadline purposes — the date a stream with no
   *  deadline of its own plans against. Absent = the last sprint's end. Set only by
   *  lib/planWindow `slicePlan`, so cutting the calendar for a snapshot doesn't move
   *  deadlines that rest on its end. */
  horizonISO?: string;
};

/**
 * LEGACY: a release cycle as persisted through schema v33 — a team's sprint
 * schedule, work streams and events for one release. Since v34 the team owns its
 * plan ({@link Plan}); this shape survives only for the migration and the seed-choice
 * screen (releases parked until each team picks its seed).
 */
export interface Release {
  id: string;
  name: string;
  startISO: string;
  teamId: string;
  workStreams: WorkStream[];
  events: ReleaseEvent[];
  sprints: Sprint[];
  /** The release's plan-wide code check-in deadline. null = the last sprint's end.
   *  Carried onto the team at seeding, and since v36 onto its streams instead
   *  (lib/buildDeadline `stampPlanFreeze`): a team has no plan-wide freeze. */
  codeFreezeISO: string | null;
  externalId: string | null;
  connector: ReleaseConnector | null;
  sync: SyncStatus | null;
  /** Auto-sync cadence in minutes for a connector release: while the release is open,
   *  a background sync runs every N minutes. null/absent (the default) = no auto-sync;
   *  the user syncs manually. Only 10/30/60 are offered in the UI, but any positive
   *  number is honored. App-owned; ignored for Local releases (they never sync). */
  autoSyncMinutes?: number | null;
  /** Calendar length (in days) of every sprint in this release. Uniform across the
   *  release and fixed at creation — not editable. For local releases this drives
   *  buildSprints; for connector releases sprints come from the external system and
   *  may vary, so this holds a nominal value only and is not used for generation. */
  sprintLengthDays: number;
  /** Snapshot of the connector's vocabulary (item-type catalog + status
   *  vocabulary), taken at each sync. Lets the app interpret synced items'
   *  attributes and native statuses (labels, enum options, lock state) offline,
   *  and keeps already-synced items stable if the connector's live catalog
   *  changes between syncs. null/absent = never synced or Local release. */
  catalog?: ReleaseCatalog | null;
  /** Transient reattach hint carried by an imported share link: the sharer's
   *  app-owned `nonContributing` flag per member (keyed by `externalId`). The team
   *  doesn't exist yet at import time (teamId is unbound until first sync), so these
   *  wait here until applySync creates the members, then seed their flag in place of
   *  the connector's. Consumed and cleared by the first sync. Absent otherwise. */
  pendingMemberOverrides?: MemberOverride[];
}

/** A member's app-owned `nonContributing` flag, keyed by connector `externalId`.
 *  Travels in a share link and reattaches on the recipient's first sync. */
export interface MemberOverride {
  externalId: string;
  nonContributing: boolean;
}

/** A single piece of work. Belongs to one release, optionally assigned to a work
 *  stream and a sprint (null sprint = backlog). Synced items track a dirty/baseline
 *  pair so local edits can be previewed and pushed back to the external system. */
export interface WorkItem {
  id: string;
  /** The team whose plan this item is on. (Through schema v33: `releaseId`.) */
  teamId: string;
  workStreamId: string | null;
  sprintId: string | null;
  key: string;
  subject: string;
  description: string;
  status: Status;
  points: number | null;
  externalId: string | null;
  assignedMemberId: string | null;
  /** The build/release label this item originated from, if it was pulled from a prior release. Set by the connector. */
  build: string | null;
  /** Connector-owned deep link: absolute URL to this item in the external system
   *  (e.g. its issue page), opened in a new tab. Set by sync (external wins), null
   *  for local items or when the backend exposes no addressable page. */
  externalUrl: string | null;
  /** Format of the description field. Absence or 'text' means plain text; 'html' means sanitized HTML from a connector. */
  descriptionFormat?: 'text' | 'html';
  /**
   * When the item came into existence, and when it last changed — full ISO-8601
   * instants (not the bare local 'YYYY-MM-DD' every other date in the app uses),
   * because "last modified" moves several times a day.
   *
   * Ownership follows the item: on a synced item both are connector-owned and
   * external always wins, exactly like {@link build} and {@link externalUrl} — a
   * local pending edit deliberately does NOT touch `updatedISO`, since inventing
   * a modify time the backend never recorded would only be overwritten on the
   * next sync. On a local item the app stamps both. Null when unknown: items
   * that predate this field, and connectors that send no timestamps.
   */
  createdISO: string | null;
  updatedISO: string | null;
  /** Display name of whoever created the item. Connector-owned and read-only, on the
   *  same terms as {@link createdISO}: external wins on every sync. Null on local
   *  items (the app has no user identity to stamp) and wherever the backend records
   *  no author. */
  createdBy: string | null;
  /**
   * App-owned: the first local day this item was seen Blocked, in its current spell
   * of being blocked; null while it isn't. Like the sprint readings it is observed,
   * never set by the connector, and survives sync (store/migrate.ts
   * `stampBlockedSince`). Because it is observed it is a LOWER bound — the item has
   * been blocked at least since this day; it may have been blocked unseen before.
   * Leaving Blocked clears it, so a second spell starts a new count.
   */
  blockedSinceISO: string | null;
  /** Writeable fields edited locally since last sync/push, awaiting push. Empty for clean items. */
  dirtyFields: string[];
  /**
   * Last value seen from the connector for this item's writeable fields, keyed by
   * the same local field names used in {@link dirtyFields}: 'points' (number),
   * 'sprint' (local sprintId | null), and any writeable vocabulary keys
   * (FieldSpec.key → AttrValue). This is the baseline a dirty edit diverges from —
   * used to preview a pending push (old → new) and to revert an item back to its
   * synced value. Null for local (never-synced) items, where no baseline exists.
   */
  syncedValues?: Record<string, AttrValue> | null;
  /** Work item type (Bug, Story, Task, etc.). Connector-supplied and read-only. Null for local items or when unset. */
  itemType: ItemType | null;
  /**
   * The item's native workflow state — the connector's real status (e.g. "QA
   * Verify"), denormalized as {id, label} like itemType. `status` carries this
   * state's canonical *category*, which is what every derivation computes over;
   * this adds the true state for display/edit. Null for local items or when the
   * backend has no richer workflow than the canonical five.
   */
  statusNative?: { id: string; label: string } | null;
  /**
   * Connector vocabulary values keyed by FieldSpec.key — fields the connector's
   * catalog declares but that don't map to a canonical concept (e.g. a Bug's
   * severity). Interpreted via the release's catalog snapshot; rendered read-only.
   * Absence means none. Connector-owned: external wins on sync.
   */
  attributes?: Record<string, AttrValue>;
  /**
   * A locally-created item on a connector release that has NOT yet been created in
   * the external system — it lives in the push queue and is sent (via the connector's
   * create endpoint) on the next Push, then reconciled into a synced item
   * (externalId assigned, flag cleared). Always false/absent for synced items and for
   * items on local releases (those are simply local, never pushed). See push.ts
   * `buildCreateRequest` and the store's `pushRelease` flush.
   */
  pendingCreate?: boolean;
  /**
   * Why this item's last push failed, kept until the next push of this item
   * succeeds. Absent/null when the item is clean or last pushed fine.
   *
   * Persisted rather than held in memory because a push failure is not a moment,
   * it is a state: the edit is still queued, still unsent, and still the user's to
   * resolve. The failure used to live in a 2.4-second toast that named no item, so
   * a partial push left the user knowing something had gone wrong and nothing
   * about what. Surviving a reload is the whole point.
   *
   * `fieldErrors` mirrors the connector's own attribution (contract `FieldError`)
   * so the item modal can mark the offending inputs rather than printing prose;
   * empty when the service couldn't attribute the failure to a field.
   */
  lastPushError?: PushError | null;
}

/** A failed push, recorded on the item it belongs to. */
export interface PushError {
  /** When the push that failed was attempted. */
  atISO: string;
  /** Stands alone — shown whether or not `fieldErrors` has anything. */
  message: string;
  /** Field-keyed detail, where the connector could attribute it. */
  fieldErrors: { field: string; message: string }[];
  /** Whether the failure was creating the item or updating an existing one. The
   *  remedies differ: a failed create still has nothing in the external system. */
  kind: 'create' | 'update';
}

/** A work item as persisted through schema v33, when it belonged to a release. */
export type LegacyWorkItem = Omit<WorkItem, 'teamId'> & { releaseId: string };

/** The release-scoped data awaiting a seed choice: everything v33 held, kept intact
 *  until the user picks which release each team continues from. See
 *  store/seedChoice.ts and docs/team-timeline.md "Migration". */
export interface AwaitingSeed {
  teams: Roster[];
  releases: Release[];
  items: LegacyWorkItem[];
}

/** The persisted application state through schema v33: teams were rosters, and
 *  releases owned the plan. Read only by the migration and the seed choice. */
export interface LegacyAppState {
  version: number;
  teams: Roster[];
  releases: Release[];
  items: LegacyWorkItem[];
  meta: { lastSyncISO: string | null };
}

/** The entire persisted application state — the single object the store holds
 *  and serializes to localStorage. `version` drives schema migrations on load. */
export interface AppState {
  version: number;
  teams: Team[];
  items: WorkItem[];
  /** The organization's build catalog (connector-owned). */
  builds: Build[];
  meta: {
    lastSyncISO: string | null;
    /** Retired release id -> the team its plan moved to, so a link or bookmark to
     *  `/releases/<old id>` still lands somewhere (lib/routes `teamPathForReleasePath`). Written by the seed choice. */
    releaseRedirects?: Record<string, string>;
  };
  /** Present only between the v33 → v34 upgrade and the user's seed choice. While
   *  it is set, the app shows the seed-choice screen instead of its routes. */
  awaitingSeed?: AwaitingSeed | null;
}

/** A status segment for the segmented bar: status key + count. */
export interface StatusSeg {
  k: Status;
  v: number;
}
