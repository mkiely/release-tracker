// Pure derivations over the domain model — capacity, velocity, health, runway.
//
// Everything here is a function of its arguments alone: no store access, no
// dates read from the clock unless passed in. That's what makes the planning
// maths testable, and it's why `today` is a parameter throughout.

import { STATUSES, type PlanningState, type EventImportance, type Plan, type Sprint, type StatusSeg, type Roster, type WorkItem, type WorkStream } from '../types';
import { between, dOf, fmtShort, todayISO, workdaysInRange } from './dates';

/** Full capacity in person-days: contributing members × the sprint's actual business days. */
export const fullCap = (team: Roster | undefined, sprint: Sprint): number =>
  team ? team.members.filter((m) => !m.nonContributing).length * workdaysInRange(sprint.startISO, sprint.endISO) : 0;

/** Fraction of capacity remaining after person-days off (clamped to [0, ∞)). */
export const capPct = (team: Roster | undefined, sprint: Sprint, daysOff: number): number => {
  const f = fullCap(team, sprint);
  return f > 0 ? Math.max(0, (f - daysOff) / f) : 0;
};

/** Sprint velocity in points: team velocity scaled by capacity %, rounded. */
export const sprintVel = (team: Roster | undefined, sprint: Sprint, daysOff: number): number =>
  Math.round((team ? team.velocity : 0) * capPct(team, sprint, daysOff));

/**
 * Planned velocity for a sprint, in points — the point-in-time-aware reading of
 * its commitment. A frozen `plannedVelocity` baseline wins (a started sprint's
 * commitment is a historical fact and must not move when `team.velocity` later
 * changes); otherwise it derives live from the current team velocity, exactly as
 * a future sprint should. The freeze itself happens in stampStartedSprints (store);
 * this is the read side every metric uses. See docs/metrics.md.
 *
 * A `0` (or null) baseline means "no real baseline" — never a genuine commitment of
 * zero points. It re-derives live, so a sprint that started while the team velocity
 * was still unset (0 — the default for connector releases) picks up a meaningful
 * planned figure the moment a velocity is set, instead of being trapped at 0.
 */
export const plannedVel = (team: Roster | undefined, sprint: Sprint): number =>
  sprint.plannedVelocity || sprintVel(team, sprint, sprint.daysOff);

/** The sprint whose date range contains today, or null. */
export const activeSprint = (release: Plan): Sprint | null =>
  release.sprints.find((s) => between(todayISO(), s.startISO, s.endISO)) || null;

/** Events whose span overlaps a sprint's range, sorted by start. A span that
 *  crosses a sprint boundary shows on every sprint it touches, so a reader of any
 *  one row still sees that the days are taken. */
export const eventsIn = (release: Plan, sp: Sprint) =>
  release.events
    .filter((e) => e.startISO <= sp.endISO && e.endISO >= sp.startISO)
    .sort((a, b) => (a.startISO < b.startISO ? -1 : 1));

/** Calendar chip shown on a sprint row/header — either a stored ReleaseEvent or the
 *  app-derived code-freeze marker (see CODE_FREEZE_CHIP_ID). `critical` drives the
 *  warning tone so the freeze reads as more consequential than a routine milestone;
 *  unlike a real ReleaseEvent it isn't user-editable from the chip — the code freeze
 *  has its own dedicated editor (release settings / work-stream override). */
export interface EventChip {
  id: string;
  label: string;
  /** Inclusive whole-day span; equal for a one-day event and for every freeze. */
  startISO: string;
  endISO: string;
  /** A real event's importance (its tone). Freeze chips leave it unset and use
   *  `critical`, so a deadline never reads as just another important event. */
  importance?: EventImportance;
  critical?: boolean;
}

/** Sentinel id for a synthesized build-freeze chip — not a real ReleaseEvent. */
export const CODE_FREEZE_CHIP_ID = 'code-freeze';

/** Prefix for a work stream's own freeze chip: `code-freeze:<wsId>`. */
const STREAM_FREEZE_CHIP_PREFIX = 'code-freeze:';
/** Prefix for a build's freeze chip: `code-freeze:build:<label>`, and for several
 *  streams' overrides sharing a date: `code-freeze:own:<date>`. Both are checked
 *  before the stream prefix they extend. */
const BUILD_FREEZE_CHIP_PREFIX = 'code-freeze:build:';
const OWN_FREEZE_CHIP_PREFIX = 'code-freeze:own:';

/** What an event chip's id points at: the plan's freezes (a build's chip, shared
 *  overrides, or the stream views' own freeze marker), one work stream's freeze
 *  override, or (null) a real ReleaseEvent. Callers own the modal mapping — this
 *  keeps the sentinel ids from leaking as magic strings into every hook. */
export const parseFreezeChipId = (id: string): { kind: 'plan' } | { kind: 'stream'; wsId: string } | null => {
  if (id === CODE_FREEZE_CHIP_ID || id.startsWith(BUILD_FREEZE_CHIP_PREFIX) || id.startsWith(OWN_FREEZE_CHIP_PREFIX)) return { kind: 'plan' };
  if (id.startsWith(STREAM_FREEZE_CHIP_PREFIX)) return { kind: 'stream', wsId: id.slice(STREAM_FREEZE_CHIP_PREFIX.length) };
  return null;
};

/** The freeze chips landing in this sprint, one per freeze (freezeGroups): a build
 *  any counted stream is tracking, or overrides sharing a date. A lone override
 *  leads to its stream; anything shared leads to the plan's freezes. A team has no
 *  plan-wide freeze (schema v36), so these are the only freezes there are; a stream
 *  with neither plans to the calendar's end, which needs no chip. Muted streams are
 *  not this team's work and draw none. */
const freezeChips = (plan: Plan, sp: Sprint): EventChip[] =>
  freezeGroups(streamDeadlines(plan))
    .filter((g) => between(g.dateISO, sp.startISO, sp.endISO))
    .map((g) => {
      const day = { startISO: g.dateISO, endISO: g.dateISO, critical: true };
      if (g.build !== null) return { id: `${BUILD_FREEZE_CHIP_PREFIX}${g.build}`, label: `${g.build} freeze`, ...day };
      const [only] = g.streams;
      return g.streams.length === 1
        ? { id: `${STREAM_FREEZE_CHIP_PREFIX}${only.id}`, label: `${only.name} freeze`, ...day }
        : { id: `${OWN_FREEZE_CHIP_PREFIX}${g.dateISO}`, label: `${g.streams.length} streams' freeze`, ...day };
    });

/** eventsIn, plus the synthesized freeze chips landing in this sprint (freezeChips). */
export const sprintEventChips = (plan: Plan, sp: Sprint): EventChip[] =>
  [...eventsIn(plan, sp), ...freezeChips(plan, sp)].sort((a, b) => (a.startISO < b.startISO ? -1 : 1));

/** The code-freeze chip for one work stream in a sprint: its own deadline (override
 *  or build, see streamDeadline), when that falls inside this sprint. Drives the
 *  freeze marker in the work-stream views, which show one stream's deadline rather
 *  than the plan's events. null for a stream with no deadline of its own — the
 *  calendar's end isn't a freeze — and for the Unassigned bucket (`ws` null). */
export const streamCodeFreezeChip = (plan: Plan, sp: Sprint, ws: WorkStream | null): EventChip | null => {
  const d = ws && streamDeadline(plan, ws);
  if (!d || !between(d.dateISO, sp.startISO, sp.endISO)) return null;
  return { id: CODE_FREEZE_CHIP_ID, label: d.build ? `${d.build} freeze` : 'Code freeze', startISO: d.dateISO, endISO: d.dateISO, critical: true };
};

/** Per-status counts (non-zero only) for the segmented status bar. */
export const statusSegs = (items: WorkItem[]): StatusSeg[] =>
  STATUSES.map((k) => ({ k, v: items.filter((i) => i.status === k).length })).filter((s) => s.v > 0);

/** Sum of story points across a set of work items. Null points contribute 0. */
export const sumPoints = (items: { points: number | null }[]): number =>
  items.reduce((a, i) => a + (i.points ?? 0), 0);

export interface StreamHealth {
  /** Number of work items in the stream (regardless of points). Lets the forecast
   *  tell "no items" apart from "items exist but none are estimated yet". */
  itemCount: number;
  totalPts: number;
  donePts: number;
  remainingPts: number;
  blockedPts: number;
  /** Points-based completion, 0–100. */
  pct: number;
  /** Non-zero points by status, for the progress/breakdown bar. */
  pointsByStatus: StatusSeg[];
  /** Incomplete items, and how many of them carry no estimate. An unpointed item adds
   *  0 to every figure above, so a stream full of them looks lighter than it is — the
   *  verdicts can't see the work, which is why it is counted separately. */
  openCount: number;
  unpointedCount: number;
}

/** Share of a stream's open items that may be unpointed before the flag escalates
 *  from a note to a warning. Below it the usual trickle of new tickets awaiting the
 *  weekly estimation meeting; above it the stream's verdicts rest on a minority of
 *  its work. */
export const UNPOINTED_WARN_SHARE = 0.25;

/** A zero is not a reading: null and 0 both mean nobody has estimated it. Complete
 *  items are excluded — a finished ticket needs no estimate to plan around. */
export const isUnpointed = (i: Pick<WorkItem, 'points' | 'status'>): boolean =>
  i.status !== 'Complete' && !(i.points != null && i.points > 0);

/** Every item done: the stream has work, and none of it is open. Unpointed or
 *  unestimated doesn't matter once it's finished, and nor does the engineer count —
 *  done is a fact about the items, so it's read before any of those gates. */
export const isFinished = (h: Pick<StreamHealth, 'itemCount' | 'openCount'>): boolean => h.itemCount > 0 && h.openCount === 0;

/** Days blocked at which an item reads as long-blocked — about a working week. */
export const BLOCKED_LONG_DAYS = 7;

export interface BlockedAge {
  /** The first day it was seen Blocked in this spell (WorkItem.blockedSinceISO). */
  sinceISO: string;
  /** Calendar days from then to `today`. A lower bound, like the date it counts from. */
  days: number;
  long: boolean;
}

/** How long a Blocked item has been blocked, as observed; null when it isn't Blocked
 *  or hasn't been seen blocked yet. */
export function blockedAge(item: Pick<WorkItem, 'status' | 'blockedSinceISO'>, today: string = todayISO()): BlockedAge | null {
  if (item.status !== 'Blocked' || !item.blockedSinceISO) return null;
  const days = Math.max(0, Math.round((dOf(today).getTime() - dOf(item.blockedSinceISO).getTime()) / 86_400_000));
  return { sinceISO: item.blockedSinceISO, days, long: days >= BLOCKED_LONG_DAYS };
}

/** True when enough of the open work is unpointed that the stream's verdicts
 *  shouldn't be trusted at face value. */
export const unpointedWarns = (h: Pick<StreamHealth, 'openCount' | 'unpointedCount'>): boolean =>
  h.unpointedCount > 0 && h.unpointedCount / h.openCount >= UNPOINTED_WARN_SHARE;

/**
 * Current-state completion metrics for a work stream (points-based). Deliberately
 * carries no finish projection or on-track verdict: in this domain past sprints
 * are always fully complete (incomplete items roll forward), so a meaningful
 * "health" verdict is a forward capacity question — see docs/work-stream-health.md.
 */
export function streamHealth(items: WorkItem[]): StreamHealth {
  const pts = (pred: (i: WorkItem) => boolean) =>
    items.reduce((a, i) => (pred(i) ? a + (i.points ?? 0) : a), 0);
  const totalPts = pts(() => true);
  const donePts = pts((i) => i.status === 'Complete');
  const blockedPts = pts((i) => i.status === 'Blocked');
  const remainingPts = Math.max(0, totalPts - donePts);
  const pct = totalPts > 0 ? Math.round((donePts / totalPts) * 100) : 0;
  const pointsByStatus = STATUSES.map((k) => ({ k, v: pts((i) => i.status === k) })).filter((s) => s.v > 0);
  const open = items.filter((i) => i.status !== 'Complete');
  return {
    itemCount: items.length, totalPts, donePts, remainingPts, blockedPts, pct, pointsByStatus,
    openCount: open.length, unpointedCount: open.filter(isUnpointed).length,
  };
}

// ── Forward capacity-fit health ─────────────────────────────────────────────
// Does a work stream's remaining work fit the remaining team capacity? This is a
// FORWARD question by design: past sprints are always fully complete (incomplete
// items roll forward), so there is no past slippage to detect — see
// docs/work-stream-health.md. Assumptions are spelled out at each step.

export type HealthVerdict = 'on-track' | 'at-risk' | 'complete' | 'no-work' | 'unconfigured' | 'unestimated';

/** The end of a plan's calendar: the deadline of a stream with none of its own,
 *  and the default window for the plan-level capacity figures. A team has no
 *  plan-wide freeze (schema v36) — every real freeze is a stream's, through its
 *  build or its override. `horizonISO` pins it when the calendar has been cut
 *  (lib/planWindow `slicePlan`). */
export const planEndISO = (plan: Pick<Plan, 'sprints' | 'horizonISO'>): string =>
  plan.horizonISO ?? plan.sprints[plan.sprints.length - 1]?.endISO ?? todayISO();

/** A stream's deadline of its own, if it has one: its override, else its target
 *  build's freeze (or the next build in the line, if it missed the target), as the
 *  plan view resolved it (lib/buildDeadline.ts). `build` names the build behind the
 *  date — null for an override. null when the stream has neither, and plans to the
 *  calendar's end instead. */
export function streamDeadline(plan: Plan, ws: WorkStream): { dateISO: string; build: string | null; source: string } | null {
  if (ws.codeFreezeISO != null) return { dateISO: ws.codeFreezeISO, build: null, source: 'stream override' };
  const bd = plan.buildDeadlines?.[ws.id];
  if (bd?.dateISO != null && bd.build != null) {
    return { dateISO: bd.dateISO, build: bd.build, source: bd.missed ? `missed ${bd.missed}, tracking ${bd.build}` : `build ${bd.build}` };
  }
  return null;
}

/** Effective code freeze for one work stream, down the deadline ladder: its own
 *  deadline (streamDeadline), else the plan's calendar end. `ws` is null for the
 *  Unassigned bucket, which has no target and takes the calendar end. */
export const effectiveStreamCodeFreeze = (plan: Plan, ws: WorkStream | null): string =>
  (ws && streamDeadline(plan, ws)?.dateISO) ?? planEndISO(plan);

/** Where a stream's effective freeze comes from, in words: the rung of the ladder
 *  {@link effectiveStreamCodeFreeze} stopped on. For the readouts that print the
 *  date ("Dec 13 (build 264.3)"). */
export function streamFreezeSource(plan: Plan, ws: WorkStream | null): string {
  const own = ws && streamDeadline(plan, ws);
  if (own) return own.source;
  const bd = ws ? plan.buildDeadlines?.[ws.id] : undefined;
  if (bd?.missed) return `missed ${bd.missed}, no next build`;
  return 'calendar end';
}

/** One stream's deadline of its own, for the listings that name them. */
export interface StreamFreeze {
  id: string;
  name: string;
  dateISO: string;
  /** The build behind the date; null for an override. */
  build: string | null;
  source: string;
}

/** Every counted stream with a deadline of its own — a build it targets or tracks
 *  after a miss, or an override — earliest first. Muted streams are not this team's
 *  work and are left out. */
export const streamDeadlines = (plan: Plan): StreamFreeze[] =>
  plan.workStreams
    .filter((ws) => !ws.muted)
    .flatMap((ws) => {
      const d = streamDeadline(plan, ws);
      return d ? [{ id: ws.id, name: ws.name, ...d }] : [];
    })
    .sort((a, b) => (a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : 0));

/** A freeze and the streams it closes: one per build, and one per date that
 *  streams' own overrides share (the v36 migration gave every stream that read the
 *  old plan-wide freeze the same override, so they'd otherwise list one by one). */
export interface FreezeGroup {
  dateISO: string;
  /** The build; null for streams' own overrides. */
  build: string | null;
  streams: StreamFreeze[];
}

/** Group stream deadlines into freezes, earliest first — what the plan header, the
 *  freezes modal and the calendar chips list. Takes the deadlines rather than the
 *  plan so a caller can narrow them first (to the streams with work left, say). */
export function freezeGroups(deadlines: readonly StreamFreeze[]): FreezeGroup[] {
  const groups = new Map<string, FreezeGroup>();
  for (const d of deadlines) {
    const key = d.build !== null ? `build:${d.build}` : `own:${d.dateISO}`;
    const g = groups.get(key);
    if (g) g.streams.push(d);
    else groups.set(key, { dateISO: d.dateISO, build: d.build, streams: [d] });
  }
  return [...groups.values()].sort((a, b) => (a.dateISO < b.dateISO ? -1 : a.dateISO > b.dateISO ? 1 : 0));
}

/** The freezes still ahead for the streams with work left, earliest first: what
 *  the plan header and the portfolio lead with. A finished stream's freeze closes it
 *  out but asks nothing of the team, so it isn't one to watch. `hasWorkLeft` is the
 *  caller's, from the items. */
export const upcomingFreezes = (plan: Plan, hasWorkLeft: (wsId: string) => boolean, today: string = todayISO()): FreezeGroup[] =>
  freezeGroups(streamDeadlines(plan).filter((d) => d.dateISO >= today && hasWorkLeft(d.id)));

/** Fractional sprint-index x-position of a date across a release's sprints, for the
 *  burndown chart's freeze marker and burn boundary: `i` at the left edge of sprint i,
 *  `i + f` a fraction f (by workdays, mirroring sprintFreezeFactor) into sprint i, and
 *  `sprints.length` at/after the last sprint's end. Keeps the drawn freeze line sitting
 *  exactly where the capacity model cuts the freeze sprint. */
export const freezeSprintX = (sprints: Sprint[], dateISO: string): number => {
  for (let i = 0; i < sprints.length; i++) {
    const sp = sprints[i];
    if (dateISO < sp.startISO) return i;
    if (dateISO <= sp.endISO) {
      const total = workdaysInRange(sp.startISO, sp.endISO);
      const frac = total > 0 ? workdaysInRange(sp.startISO, dateISO) / total : 0;
      return i + Math.min(1, Math.max(0, frac));
    }
  }
  return sprints.length;
};

/** Sprints whose range hasn't fully elapsed (endISO >= today) AND that start on or
 *  before the code freeze (no work can land in a sprint that starts after it). The
 *  active sprint is included; fully-past sprints are excluded — encoding the "past
 *  sprints are complete" domain rule. ISO date strings compare lexically. */
export const remainingSprints = (
  release: Plan,
  today: string = todayISO(),
  freezeISO: string = planEndISO(release),
): Sprint[] => release.sprints.filter((s) => s.endISO >= today && s.startISO <= freezeISO);

/** Fraction of a sprint's capacity that lands before the code freeze: 1 for sprints
 *  ending on/before it, 0 for ones starting after it (already excluded upstream by
 *  remainingSprints, but kept total here for safety), and prorated by workdays for
 *  the one sprint the freeze date falls inside. */
const sprintFreezeFactor = (sprint: Sprint, freezeISO: string): number => {
  if (sprint.endISO <= freezeISO) return 1;
  if (sprint.startISO > freezeISO) return 0;
  const total = workdaysInRange(sprint.startISO, sprint.endISO);
  return total > 0 ? workdaysInRange(sprint.startISO, freezeISO) / total : 0;
};

export interface RemainingSplit {
  /** Not-Complete points that, as scheduled, land on/before the freeze: items in a
   *  sprint starting on/before it, plus unassigned (null-sprint) items — the work that
   *  competes for the pre-freeze capacity window and is measured for capacity fit. */
  preFreezePts: number;
  /** Not-Complete points parked in sprints that start AFTER the freeze — scheduled
   *  work that won't land by the freeze as things stand. Surfaced as a callout rather
   *  than folded into the fit math. */
  postFreezePts: number;
}

/** Split a stream's remaining (not-Complete) points into pre- vs post-freeze by each
 *  item's sprint start relative to `freezeISO`, using the same boundary as
 *  remainingSprints (a sprint counts as pre-freeze when it starts on/before the freeze).
 *  Unassigned (null-sprint) items count as pre-freeze — they still need to land. This
 *  is what keeps the capacity-fit forecast from measuring deliberately post-freeze work
 *  against the pre-freeze window (which over-flagged at-risk). Pure. */
export const remainingByFreeze = (
  items: WorkItem[],
  sprints: Sprint[],
  freezeISO: string,
): RemainingSplit => {
  let preFreezePts = 0;
  let postFreezePts = 0;
  for (const i of items) {
    if (i.status === 'Complete') continue;
    const pts = i.points ?? 0;
    const sp = i.sprintId != null ? sprints.find((s) => s.id === i.sprintId) : undefined;
    if (sp && sp.startISO > freezeISO) postFreezePts += pts;
    else preFreezePts += pts;
  }
  return { preFreezePts, postFreezePts };
};

export interface ReleaseCapacity {
  remainingSprintCount: number;
  /** Σ sprintVel over remaining sprints — capacity-adjusted (respects each sprint's
   *  daysOff and, for the sprint the code freeze falls inside, prorated to only the
   *  portion of it before the freeze). */
  teamRemainingCap: number;
  contributingCount: number;
  /** Points one engineer can deliver across the remaining sprints. 0-safe. */
  perEngineerCap: number;
}

/** Remaining team capacity for a release (or one work stream's effective freeze,
 *  when it overrides the release's), split per contributing engineer. Engineers are
 *  assumed interchangeable; per-engineer velocity = team velocity ÷ contributing
 *  members. Future sprints use their own daysOff (0 unless set). */
export const releaseCapacity = (
  release: Plan,
  team: Roster | undefined,
  today: string = todayISO(),
  freezeISO: string = planEndISO(release),
): ReleaseCapacity => {
  const rem = remainingSprints(release, today, freezeISO);
  const teamRemainingCap = rem.reduce((a, sp) => a + sprintVel(team, sp, sp.daysOff) * sprintFreezeFactor(sp, freezeISO), 0);
  const contributingCount = team ? team.members.filter((m) => !m.nonContributing).length : 0;
  const perEngineerCap = contributingCount > 0 ? teamRemainingCap / contributingCount : 0;
  return { remainingSprintCount: rem.length, teamRemainingCap, contributingCount, perEngineerCap };
};

/** Remaining capacity for ONE stream, honoring its code-freeze override (falls back to
 *  the release's freeze when unset). `baseCtx` is the release-level capacity to reuse for
 *  the common no-override case, so we only recompute when a stream truly overrides. `ws`
 *  null → Unassigned (no override). The single source of the per-stream capacity window,
 *  shared by every forecast/runway consumer so a stream reads the same everywhere. */
export const streamCapacityCtx = (
  release: Plan,
  team: Roster | undefined,
  ws: WorkStream | null,
  baseCtx: ReleaseCapacity,
  today: string = todayISO(),
): ReleaseCapacity => {
  // A stream whose deadline differs from the plan-wide one — its own override, or a
  // build deadline — gets its own capacity window; the rest share `baseCtx`.
  const freeze = effectiveStreamCodeFreeze(release, ws);
  return freeze !== planEndISO(release) ? releaseCapacity(release, team, today, freeze) : baseCtx;
};

// ── Whole-release ledger (retrospective) ────────────────────────────────────
// Every capacity figure above measures what is LEFT: remaining sprints against
// remaining points. That is the right question for "can we still finish", but it
// means the verdict improves by completion alone — a release overbooked for its
// whole cycle reads identically to one comfortably staffed throughout, because
// finished streams drop out of the numerator.
//
// This is the same maths over the release's FULL window: every sprint, every
// point, complete or not. Nothing here shrinks as work lands, so it answers a
// question the forward view structurally cannot — how the release ran, not how it
// ends. See docs/capacity-history.md.
//
// It is a final-plan reading, not a time series: engineersRequired, the roster and
// each item's sprint are read at their current values, so a mid-release change in
// any of them is reported as though it had always been so. Genuine point-in-time
// history needs a stored record (that doc's Track C). What makes the capacity side
// honest anyway is plannedVel — a started sprint's commitment is frozen, so
// elapsed sprints contribute what they actually committed.

export interface ReleaseLedger {
  /** Every sprint that can hold work (i.e. starts on/before the freeze), not just
   *  the ones still to come. */
  sprintCount: number;
  /** Σ plannedVel over those sprints, prorated at the freeze — the capacity the
   *  release had in total, using each started sprint's frozen baseline. */
  totalCap: number;
  contributingCount: number;
  /** Points one engineer could deliver across the whole release. 0-safe. */
  perEngineerCap: number;
}

/** Whole-release capacity: the retrospective counterpart to {@link releaseCapacity},
 *  summing every sprint rather than only those still remaining. Takes no `today` —
 *  that is the entire point, and is why the figure is stable as the release runs. */
export const releaseLedger = (
  release: Plan,
  team: Roster | undefined,
  freezeISO: string = planEndISO(release),
): ReleaseLedger => {
  const inWindow = release.sprints.filter((sp) => sp.startISO <= freezeISO);
  const totalCap = inWindow.reduce((a, sp) => a + plannedVel(team, sp) * sprintFreezeFactor(sp, freezeISO), 0);
  const contributingCount = team ? team.members.filter((m) => !m.nonContributing).length : 0;
  return {
    sprintCount: inWindow.length,
    totalCap,
    contributingCount,
    perEngineerCap: contributingCount > 0 ? totalCap / contributingCount : 0,
  };
};

export interface StreamContention {
  /** Σ engineersRequired over the streams the caller supplied — those with work
   *  REMAINING for the forward view, those that carried any work at all for the
   *  whole-release one. */
  totalRequired: number;
  overAllocated: boolean;
  /** contributingCount / totalRequired when over-allocated, else 1. In (0, 1]. */
  scale: number;
  /** From forwardContention: the first overbooked sprint's start to the last one's
   *  end, so a reading can say WHEN. Absent for a single-moment reading. */
  overbooked?: { fromISO: string; toISO: string };
}

/** Parallelism check: if the supplied streams collectively demand more engineers
 *  than the team has, no stream can be staffed at its full ask, so effective
 *  engineers scale down proportionally. Which streams count is the caller's call —
 *  see assessStreams (remaining work) vs. assessRelease (all work). */
export const streamContention = (activeEngineerCounts: number[], contributingCount: number): StreamContention => {
  const totalRequired = activeEngineerCounts.reduce((a, n) => a + n, 0);
  const overAllocated = contributingCount > 0 && totalRequired > contributingCount;
  const scale = overAllocated ? contributingCount / totalRequired : 1;
  return { totalRequired, overAllocated, scale };
};

// ── Contention over time ────────────────────────────────────────────────────
// streamContention asks its question of one moment: add up the engineers the
// supplied streams want, compare with the team. That was exact while every stream
// shared one freeze — they all held their engineers over the same sprints. With a
// deadline per stream it isn't: a stream freezing on Dec 12 doesn't take anyone
// from January, yet a flat sum charges it against the whole calendar.
//
// So the question is asked per remaining sprint. A stream with work left holds its
// engineers from the current sprint through the one its deadline falls in — the
// same window its forecast already measures capacity over — and no further. Each
// sprint gets its own scale; a stream's contention is those scales weighted by the
// capacity each sprint gives it. When every deadline is the same, every sprint has
// the same demand and this reduces to streamContention exactly.
//
// The hold ends at the deadline, not at a forecast finish: the finish depends on the
// contention, so ending holds there would make each depend on the other.

export interface SprintDemand {
  sprint: Sprint;
  /** Ids of the reserving streams whose window covers this sprint. */
  streamIds: string[];
  contention: StreamContention;
}

export interface ForwardContention {
  /** One entry per remaining sprint (ending today or later), in calendar order. */
  perSprint: SprintDemand[];
  /** The plan-level reading: over-allocated when any remaining sprint is;
   *  totalRequired and scale are the peak sprint's. */
  plan: StreamContention;
  overbookedSprints: number;
}

/** A stream that reserves engineers: its ask and the deadline its hold runs to. */
export interface ContentionDemand {
  id: string;
  engineersRequired: number;
  freezeISO: string;
}

/** Per-sprint contention from each stream's own window. `demands` are the streams
 *  that compete (the caller's rule: reserved, not muted, work left). */
export function forwardContention(
  plan: Pick<Plan, 'sprints'>,
  demands: ContentionDemand[],
  contributingCount: number,
  today: string = todayISO(),
): ForwardContention {
  const perSprint: SprintDemand[] = plan.sprints
    .filter((sp) => sp.endISO >= today)
    .map((sprint) => {
      const holding = demands.filter((d) => sprint.startISO <= d.freezeISO);
      return {
        sprint,
        streamIds: holding.map((d) => d.id),
        contention: streamContention(holding.map((d) => d.engineersRequired), contributingCount),
      };
    });
  const peak = perSprint.reduce<SprintDemand | null>(
    (best, s) => (best == null || s.contention.totalRequired > best.contention.totalRequired ? s : best),
    null,
  );
  const overbooked = perSprint.filter((s) => s.contention.overAllocated);
  return {
    perSprint,
    plan: peak ? { ...peak.contention, overAllocated: overbooked.length > 0, overbooked: overbookedRange(overbooked) } : streamContention([], contributingCount),
    overbookedSprints: overbooked.length,
  };
}

const overbookedRange = (over: SprintDemand[]): StreamContention['overbooked'] =>
  over.length ? { fromISO: over[0].sprint.startISO, toISO: over[over.length - 1].sprint.endISO } : undefined;

/** The contention one stream works under: the sprints of its window (remaining, up
 *  to its deadline), each sprint's scale weighted by the capacity that sprint gives
 *  it — so effective capacity = engineersRequired × scale × perEngineerCap still
 *  holds, and forecast and runway read the same figure. totalRequired is the peak
 *  inside the window. A stream needn't be one of the demands (muted, Unassigned):
 *  it reads the contention of the sprints it would work in. */
export function contentionInWindow(
  fc: ForwardContention,
  team: Roster | undefined,
  freezeISO: string,
  contributingCount: number,
): StreamContention {
  const window = fc.perSprint.filter((s) => s.sprint.startISO <= freezeISO);
  if (window.length === 0) return streamContention([], contributingCount);
  let cap = 0;
  let scaled = 0;
  for (const s of window) {
    const c = sprintVel(team, s.sprint, s.sprint.daysOff) * sprintFreezeFactor(s.sprint, freezeISO);
    cap += c;
    scaled += c * s.contention.scale;
  }
  const over = window.filter((s) => s.contention.overAllocated);
  return {
    totalRequired: Math.max(...window.map((s) => s.contention.totalRequired)),
    overAllocated: over.length > 0,
    // No capacity to weight by (velocity unset): the tightest sprint's scale.
    scale: cap > 0 ? scaled / cap : Math.min(...window.map((s) => s.contention.scale)),
    overbooked: overbookedRange(over),
  };
}

export interface StreamForecast {
  verdict: HealthVerdict;
  /** Remaining (not-Complete) points measured for capacity fit — the PRE-freeze
   *  portion when a split is supplied, else all remaining points. Post-freeze work is
   *  reported separately in `postFreezeRemainingPts`. */
  remainingPts: number;
  /** Not-Complete points scheduled into sprints after the (effective) freeze — work
   *  that, as planned, won't land by then. Kept out of the fit math and surfaced as a
   *  callout. 0 when nothing is parked past the freeze (or no split was supplied). */
  postFreezeRemainingPts: number;
  engineersRequired: number | null;
  remainingSprintCount: number;
  perEngineerCap: number;
  /** engineersRequired × perEngineerCap — assumes the stream gets its full ask. */
  nominalCap: number;
  /** engineersRequired × contention.scale — what the stream realistically gets. */
  effectiveEngineers: number;
  /** effectiveEngineers × perEngineerCap. */
  effectiveCap: number;
  /** remainingPts − effectiveCap (>0 = short). */
  shortfallPts: number;
  /** Sprints needed to finish at the effective rate (Infinity if no capacity). */
  runwaySprints: number;
  /** runwaySprints − remainingSprintCount. */
  sprintsShort: number;
  /** Release is over-allocated and this stream still has work — parallelism bites. */
  contended: boolean;
  /** Plain-language one-liner for the row + modal. */
  summary: string;
  /** The stream's target build froze with work still open (lib/buildDeadline):
   *  `tracking` is the build it now forecasts against, null when its line has none
   *  left. Shown beside the verdict, not as one — "missed 264.2, on track for 264.3"
   *  is a slip that is now safe. Set by assessStreams; streamForecast alone can't
   *  know a stream's builds. */
  missedTarget?: { missed: string; tracking: string | null } | null;
}

const r0 = (n: number) => Math.round(n);

/** Forward capacity-fit forecast for one stream. Verdict is on-track when remaining
 *  work fits the contention-adjusted capacity, at-risk otherwise. */
export function streamForecast(
  health: StreamHealth,
  engineersRequired: number | null,
  ctx: ReleaseCapacity,
  contention: StreamContention,
  remainingPreFreezePts: number = health.remainingPts,
): StreamForecast {
  // The fit math runs on PRE-freeze remaining work only (default: all remaining, when
  // no split is supplied). Post-freeze work is scheduled past the deadline and can't
  // land by it, so it rides as a callout rather than inflating the capacity shortfall.
  const remainingPts = remainingPreFreezePts;
  const postFreezeRemainingPts = Math.max(0, health.remainingPts - remainingPts);
  const postNote = postFreezeRemainingPts > 0 ? ` \xb7 ${r0(postFreezeRemainingPts)} pts scheduled after freeze` : '';
  const base = {
    remainingPts,
    postFreezeRemainingPts,
    engineersRequired,
    remainingSprintCount: ctx.remainingSprintCount,
    perEngineerCap: ctx.perEngineerCap,
  };

  const inert = { nominalCap: 0, effectiveEngineers: 0, effectiveCap: 0, shortfallPts: 0, runwaySprints: 0, sprintsShort: 0, contended: false };

  // Finished is finished: every item done needs no estimate and no engineer count to
  // say so. Before those gates, a done stream with no engineers set read "Not
  // assessed" while the one beside it read "Complete".
  if (isFinished(health)) {
    return { ...base, ...inert, verdict: 'complete', effectiveEngineers: engineersRequired ?? 0, summary: 'All work complete' };
  }
  // Items exist but none carry points yet — there's nothing to measure, so this is
  // emphatically not "complete". Checked before the other gates because no amount of
  // engineer config makes an unestimated stream assessable.
  if (health.totalPts === 0 && health.itemCount > 0) {
    const n = health.itemCount;
    return { ...base, ...inert, verdict: 'unestimated', summary: `${n} item${n === 1 ? '' : 's'} not yet estimated — add points to assess capacity fit` };
  }
  if (engineersRequired == null) {
    return { ...base, ...inert, verdict: 'unconfigured', summary: 'Set engineers required to assess capacity fit' };
  }
  // Nothing was ever created. Checked BEFORE the remaining-work gate, which would
  // otherwise read 0 remaining as "all work complete" and paint an empty stream green
  // — the "0 created masquerading as 0 remaining" failure docs/metrics.md warns about.
  // The planning runway carries the consequence (capacity held against nothing).
  if (health.itemCount === 0) {
    return { ...base, ...inert, verdict: 'no-work', summary: 'No work items created — nothing to forecast' };
  }
  // "Complete" is a fact about ALL remaining work, not just the pre-freeze slice — a
  // stream with work parked after the freeze isn't done.
  // Every POINTED item is done, but open ones nobody has estimated would still be
  // left. Reading 0 remaining points as "complete" is the same trap as the all-unpointed
  // case above, one step removed: the unestimated work is invisible to the arithmetic,
  // not absent from the stream.
  if (health.remainingPts === 0 && health.unpointedCount > 0) {
    const n = health.unpointedCount;
    return { ...base, ...inert, verdict: 'unestimated', summary: `Pointed work is done, but ${n} open item${n === 1 ? ' is' : 's are'} not yet estimated` };
  }
  if (health.remainingPts === 0) {
    return { ...base, ...inert, verdict: 'complete', effectiveEngineers: engineersRequired, summary: 'All work complete' };
  }

  const contended = contention.overAllocated;
  const nominalCap = engineersRequired * ctx.perEngineerCap;
  const effectiveEngineers = engineersRequired * contention.scale;
  const effectiveCap = effectiveEngineers * ctx.perEngineerCap;
  const shortfallPts = remainingPts - effectiveCap;
  const perSprintRate = ctx.remainingSprintCount > 0 ? effectiveCap / ctx.remainingSprintCount : 0;
  const runwaySprints = perSprintRate > 0 ? remainingPts / perSprintRate : Infinity;
  const sprintsShort = runwaySprints - ctx.remainingSprintCount;

  const EPS = 0.5; // points tolerance to avoid float-noise flips
  // Work with nowhere left to land. An empty pre-freeze slice reads as a trivial fit
  // (shortfall 0 − 0), which is right while the freeze is still AHEAD — that work was
  // deliberately parked past it. Once the window is gone the same arithmetic paints a
  // stream that has already missed its freeze green, so the un-landable remainder is
  // measured in full rather than through the pre-freeze split.
  const strandedPts = ctx.remainingSprintCount === 0 ? health.remainingPts : 0;
  const verdict: HealthVerdict = shortfallPts > EPS || strandedPts > EPS ? 'at-risk' : 'on-track';

  // Open items the arithmetic above can't see. Appended to the live verdicts only: the
  // gates above already name the unestimated case themselves.
  const unpointedNote = health.unpointedCount > 0 ? ` \xb7 ${health.unpointedCount} open item${health.unpointedCount === 1 ? '' : 's'} not yet pointed` : '';
  const when = contention.overbooked ? ` ${fmtShort(contention.overbooked.fromISO)} – ${fmtShort(contention.overbooked.toISO)}` : '';
  const overbook = contended ? ` \xb7 team overbooked${when} (${contention.totalRequired} req / ${ctx.contributingCount} avail)` : '';
  let summary: string;
  if (strandedPts > EPS && remainingPts === 0) {
    // The freeze is behind us and everything left sits past it — the case that used to
    // read "Nothing due before freeze" and score green.
    summary = `Freeze passed with ${r0(strandedPts)} pts outstanding → won't land in this window`;
  } else if (remainingPts === 0) {
    // All remaining work is parked after a freeze that is still ahead — nothing is due
    // before it, so the pre-freeze window fits trivially. The callout carries the rest.
    summary = `Nothing due before freeze${postNote}`;
  } else if (ctx.remainingSprintCount === 0) {
    summary = `${remainingPts} pts left, no sprints remaining → won't land${postNote}`;
  } else if (!Number.isFinite(runwaySprints)) {
    summary = `${remainingPts} pts left, no forward capacity (check team velocity)${postNote}`;
  } else if (verdict === 'on-track') {
    summary = `${remainingPts} pts left \xb7 ${engineersRequired} eng \xd7 ~${r0(perSprintRate)} pts/sprint \xd7 ${ctx.remainingSprintCount} = ${r0(effectiveCap)} cap → fits${overbook}${postNote}${unpointedNote}`;
  } else {
    const short = Math.max(1, Math.ceil(sprintsShort));
    const rem = ctx.remainingSprintCount;
    summary = `${remainingPts} pts left, ~${runwaySprints.toFixed(1)} sprints required at ${engineersRequired} eng → short by ~${short} sprint${short !== 1 ? 's' : ''} (${rem} sprint${rem === 1 ? ' remains' : 's remain'})${overbook}${postNote}${unpointedNote}`;
  }

  return { ...base, verdict, nominalCap, effectiveEngineers, effectiveCap, shortfallPts, runwaySprints, sprintsShort, contended, summary };
}

// ── Planning runway / proactive ticket creation ─────────────────────────────
// The inverse of streamForecast. streamForecast asks "is there too MUCH work for
// the remaining capacity?"; this asks "is there too LITTLE created work to fill
// the capacity we're holding for this stream?" A large unclaimed runway is both a
// "create tickets sooner" nudge AND a measurability warning: with little/no work
// planned there's nothing to forecast or measure attainment against, so the
// stream is un-judgeable rather than green. See docs/metrics.md.

/** When a finished stream closes out: it leaves the plan for the Completed fold and
 *  its planning chip reads "Closed out". See streamCloseOut. */
export interface CloseOut {
  /** Its close-out moment has passed. */
  closed: boolean;
  /** When it closes (or closed); null when nothing dates it. */
  dateISO: string | null;
  /** What closes it, in words: "the 264.3 freeze", "its own freeze". */
  by: string;
}

/**
 * When a finished stream closes out. A stream isn't over when its last item is done
 * — it shipped when the build it aimed at froze. So it closes out at its deadline:
 * its own override, else its target build's freeze. A target already frozen (a
 * missed one, now tracking the next) closed it on the spot. A stream with no
 * deadline of its own closes when the last sprint holding its work ends; one whose
 * items carry no sprint has nothing to wait for. Closed once that date has passed —
 * the day itself still belongs to the freeze, as in lib/buildDeadline.
 *
 * Only meaningful for a finished stream (isFinished); callers ask it of those.
 */
export function streamCloseOut(
  plan: Plan,
  ws: WorkStream,
  items: readonly Pick<WorkItem, 'sprintId'>[],
  today: string = todayISO(),
): CloseOut {
  const at = (dateISO: string | null, by: string): CloseOut => ({ closed: dateISO === null || dateISO < today, dateISO, by });
  if (ws.codeFreezeISO != null) return at(ws.codeFreezeISO, 'its own freeze');
  const bd = plan.buildDeadlines?.[ws.id];
  if (bd?.missed) return { closed: true, dateISO: null, by: `the ${bd.missed} freeze` };
  if (bd?.dateISO != null && bd.build != null) return at(bd.dateISO, `the ${bd.build} freeze`);
  const endOf = new Map(plan.sprints.map((sp) => [sp.id, sp.endISO] as const));
  const lastEnd = items.reduce<string | null>((max, i) => {
    const end = i.sprintId ? endOf.get(i.sprintId) ?? null : null;
    return end !== null && (max === null || end > max) ? end : max;
  }, null);
  return at(lastEnd, "its last sprint's end");
}

export type RunwayVerdict =
  | 'unplanned' // no items at all — nothing to measure (un-judgeable)
  | 'unestimated' // items exist but none carry points (un-judgeable)
  | 'unconfigured' // engineersRequired unset — can't size the held capacity (un-judgeable)
  | 'complete' // CLOSED OUT: every item done and its deadline passed (see streamCloseOut)
  | 'done' // every item done, its deadline still ahead: closing out, engineers free
  | 'past-deadline' // work left, but no sprint remains before its deadline
  | 'under-planned' // held capacity materially exceeds created remaining work (planning still open)
  | 'over-reserved' // planning is COMPLETE, yet reserved engineers exceed the defined scope
  | 'planned'; // created work reasonably fills the held capacity

export interface StreamRunway {
  verdict: RunwayVerdict;
  /** False for the un-judgeable verdicts — a runway figure you can't stand a green behind. */
  judgeable: boolean;
  engineersRequired: number | null;
  remainingSprintCount: number;
  /** Effective (contention-adjusted) capacity reserved for this stream over the
   *  remaining sprints — engineersRequired × contention.scale × perEngineerCap.
   *  Uses the SAME capacity baseline as streamForecast so a stream can never be
   *  both "too much work" (at-risk) and "too little created" (under-planned) at
   *  once (see docs/metrics.md "Reconciling at-risk vs under-planned"). */
  availableCap: number;
  /** Remaining (not-Complete) points of created items, current+future (== health.remainingPts; past is complete). */
  createdRemainingPts: number;
  /** max(0, availableCap − createdRemainingPts) — capacity held but not yet planned. */
  unclaimedRunway: number;
  /** unclaimedRunway expressed in sprints of this stream's own held capacity. */
  unclaimedSprints: number;
  /** unclaimedRunway when the verdict is `over-reserved` (planning complete, capacity
   *  held beyond the defined scope), else 0 — the points a scope-settled stream could
   *  give back. Feeds the release-level reservationBalance roll-up. */
  overReservedPts: number;
  /** perEngineerCap for this stream's window, so the roll-up can convert points of
   *  slack/shortfall into engineer-equivalents. 0 when there's no forward capacity. */
  perEngineerCap: number;
  /** Not-Complete items planned into a sprint beyond the next one (proactive-planning signal). */
  itemsBeyondNext: number;
  /** The stream's planning posture (see WorkStream.planningState) — drives whether
   *  unclaimed capacity reads as under-planned (open), muted (deferred), or
   *  over-reserved (complete). */
  planningState: PlanningState;
  /** User silenced the proactive-creation alarm (planningState === 'deferred').
   *  Never promotes to green. Named for the alarm, not the stream: WorkStream.muted
   *  is an unrelated flag meaning "not this team's work at all". */
  alarmMuted: boolean;
  /** Under-planned AND nothing created beyond the next sprint AND the alarm isn't
   *  silenced — the "only one sprint ahead" smell. */
  alarm: boolean;
  /** Release is over-allocated, so this stream's reserved capacity was scaled down. */
  contended: boolean;
  /** Plain-language one-liner for the row + modal. */
  summary: string;
}

/** Tolerate up to ~1 sprint of unclaimed held capacity before flagging under-planned. */
const RUNWAY_SPRINT_TOLERANCE = 1;

/**
 * Forward planning-runway signal for one stream: does the created work fill the
 * capacity reserved for it over the remaining sprints? Measured against the same
 * contention-adjusted EFFECTIVE capacity as streamForecast (so the two verdicts
 * sit on one spectrum and can't contradict — an overbooked, over-capacity stream
 * reads at-risk on the forecast and simply "not under-planned" here, rather than
 * paradoxically holding "unclaimed" capacity the team can't actually provide).
 * `contention` is the release-level parallelism check; `itemsBeyondNext` and
 * `planningState` come from the caller. Un-judgeable gates run first, mirroring
 * streamForecast — an empty or unestimated stream reads "can't tell", never green.
 *
 * `planningState` shapes how unclaimed capacity reads: `'open'` → under-planned (+
 * proactive-creation alarm); `'deferred'` → same but the alarm is muted; `'complete'`
 * → the created work IS the whole scope, so unclaimed capacity is OVER-reservation
 * (engineers held beyond the defined scope) rather than a planning gap.
 */
export function streamRunway(
  health: StreamHealth,
  engineersRequired: number | null,
  ctx: ReleaseCapacity,
  contention: StreamContention,
  opts: { itemsBeyondNext: number; planningState: PlanningState; remainingPreFreezePts?: number; closeOut?: CloseOut | null },
): StreamRunway {
  const { itemsBeyondNext, planningState } = opts;
  const alarmMuted = planningState === 'deferred';
  const scopeComplete = planningState === 'complete';
  const contended = contention.overAllocated;
  const base = {
    engineersRequired,
    remainingSprintCount: ctx.remainingSprintCount,
    overReservedPts: 0,
    perEngineerCap: ctx.perEngineerCap,
    itemsBeyondNext,
    planningState,
    alarmMuted,
    contended,
  };
  const inert = { availableCap: 0, createdRemainingPts: health.remainingPts, unclaimedRunway: 0, unclaimedSprints: 0, alarm: false };

  // Finished first, as in streamForecast: the reservation and the window it's measured
  // over stop meaning anything once the work is done. Measuring them anyway read a
  // stream that finished early as over-reserved (or under-planned): every sprint left
  // before its deadline counted as capacity held beyond scope, when contention had
  // already released its engineers. What's left to say is whether it has closed out.
  if (isFinished(health)) {
    const co = opts.closeOut;
    const when = co?.dateISO ? ` (${fmtShort(co.dateISO)})` : '';
    if (!co || co.closed) {
      return { ...base, ...inert, verdict: 'complete', judgeable: true, summary: co ? `All work done \xb7 closed out at ${co.by}${when}` : 'All work done \xb7 closed out' };
    }
    return { ...base, ...inert, verdict: 'done', judgeable: true, summary: `All work done \xb7 closes out at ${co.by}${when} \xb7 its engineers are free now` };
  }

  // A scope-settled stream can legitimately have no/unestimated items (it's declaring
  // "this is all the work"), so it skips the "unplanned" gate and flows to the
  // reservation check below — where held-but-unbacked capacity reads as over-reserved.
  if (health.itemCount === 0 && !scopeComplete) {
    const held = engineersRequired != null ? ` (${r0(engineersRequired * contention.scale * ctx.perEngineerCap)} pts reserved)` : '';
    return { ...base, ...inert, verdict: 'unplanned', judgeable: false, summary: `Nothing created${held} — unassessable until work is planned` };
  }
  if (health.itemCount > 0 && health.totalPts === 0) {
    const n = health.itemCount;
    return { ...base, ...inert, verdict: 'unestimated', judgeable: false, summary: `${n} item${n === 1 ? '' : 's'} not yet estimated — can't tell if reserved capacity is filled` };
  }
  if (engineersRequired == null) {
    return { ...base, ...inert, verdict: 'unconfigured', judgeable: false, summary: 'Set engineers required to assess planning runway' };
  }
  if (ctx.remainingSprintCount === 0) {
    // Not finished (that returned above), so work is left with no sprint to do it in
    // — unless the stream is empty with its scope settled, which has nothing to miss.
    return health.remainingPts > 0 || health.unpointedCount > 0
      ? { ...base, ...inert, verdict: 'past-deadline', judgeable: true, summary: 'No sprints remain before its deadline, with work still open' }
      : { ...base, ...inert, verdict: 'complete', judgeable: true, summary: 'No sprints remaining — nothing left to plan' };
  }

  // Effective capacity: the stream's share after the release-level contention scale,
  // matching streamForecast.effectiveCap. When the release is overbooked this shrinks,
  // so "unclaimed runway" reflects capacity the team can REALISTICALLY give the stream.
  const availableCap = engineersRequired * contention.scale * ctx.perEngineerCap;
  // Only pre-freeze remaining work competes for the reserved (pre-freeze) window;
  // work parked after the freeze mustn't mask an under-planned window (default: all
  // remaining, when no split is supplied).
  const createdRemainingPts = opts.remainingPreFreezePts ?? health.remainingPts;
  const unclaimedRunway = Math.max(0, availableCap - createdRemainingPts);
  const perSprintHeld = availableCap / ctx.remainingSprintCount;
  const unclaimedSprints = perSprintHeld > 0 ? unclaimedRunway / perSprintHeld : 0;
  const materialSlack = unclaimedSprints > RUNWAY_SPRINT_TOLERANCE;

  let verdict: RunwayVerdict;
  let alarm = false;
  let summary: string;

  if (scopeComplete) {
    // Planning is done — the created work is the whole scope. Leftover reserved
    // capacity is over-reservation (engineers held beyond what the scope needs), not a
    // planning gap. Never alarms; the release-level roll-up turns it into a rebalancing
    // suggestion.
    verdict = materialSlack ? 'over-reserved' : 'planned';
    if (verdict === 'over-reserved') {
      const backing = createdRemainingPts / perSprintHeld; // sprints of work the reservation actually has
      summary = `Scope settled: ~${r0(unclaimedRunway)} pts of reserved capacity beyond defined scope (${engineersRequired} eng holds ~${ctx.remainingSprintCount} sprint${ctx.remainingSprintCount === 1 ? '' : 's'}, scope needs ~${backing.toFixed(1)})`;
    } else {
      summary = 'Scope settled: reserved capacity matches defined work';
    }
  } else {
    const underPlanned = materialSlack;
    verdict = underPlanned ? 'under-planned' : 'planned';
    // The "only planning one sprint ahead" smell: holding 2+ sprints of capacity
    // with nothing created beyond the next sprint. Mute silences the alarm only —
    // the verdict stays under-planned (never promoted to green).
    alarm = underPlanned && itemsBeyondNext === 0 && ctx.remainingSprintCount > 1 && !alarmMuted;
    if (underPlanned) {
      summary = `~${r0(unclaimedRunway)} pts over ${ctx.remainingSprintCount} sprint${ctx.remainingSprintCount === 1 ? '' : 's'} remaining at ${engineersRequired} eng capacity remaining`;
      if (alarm) summary += ' \xb7 nothing created beyond the next sprint';
      else if (alarmMuted && itemsBeyondNext === 0 && ctx.remainingSprintCount > 1) summary += ' \xb7 alarm muted (planning deferred)';
      else if (contended) summary += ' \xb7 capacity scaled for team overbooking';
    } else {
      summary = unclaimedRunway > 0 ? `Reserved capacity is planned (~${r0(unclaimedRunway)} pts headroom)` : 'Reserved capacity fully planned';
    }
  }

  const overReservedPts = verdict === 'over-reserved' ? unclaimedRunway : 0;
  return { ...base, verdict, judgeable: true, availableCap, createdRemainingPts, unclaimedRunway, unclaimedSprints, overReservedPts, alarm, summary };
}

// ── Reservation balance (work vs engineers assigned) ────────────────────────
// The release-level pairing of the two per-stream signals: streams that are at-risk
// (too much work for their reserved engineers) against streams that are over-reserved
// (scope settled, engineers held beyond the defined work). When both exist, reserved
// engineers could move from the latter to the former — a rebalancing suggestion, not
// an alarm. Only scope-settled slack counts as movable: an open stream's "unclaimed"
// capacity might just be tickets not written yet, so it isn't offered up.

export interface ReservationInput {
  name: string;
  /** streamForecast.shortfallPts (counted only when the stream is at-risk). */
  shortfallPts: number;
  atRisk: boolean;
  /** streamRunway.overReservedPts (non-zero only for scope-settled streams). */
  overReservedPts: number;
  /** Per-engineer capacity for the stream's window, to convert points ↔ engineers. */
  perEngineerCap: number;
}

export interface ReservationBalance {
  /** Σ engineer-equivalents of over-reserved capacity across scope-settled streams. */
  overReservedEngineers: number;
  /** Σ engineer-equivalents of shortfall across at-risk streams. */
  shortEngineers: number;
  /** Stream names contributing over-reservation / shortfall, largest first. */
  overReservedStreams: string[];
  shortStreams: string[];
  /** Meaningful slack exists that could cover meaningful shortfall. */
  rebalanceable: boolean;
  /** Plain-language rebalancing suggestion, or '' when there's nothing to suggest. */
  summary: string;
}

/** ~half an engineer of slack AND shortfall before a rebalance is worth surfacing. */
const RESERVATION_ENGINEER_TOLERANCE = 0.5;

/** Pair over-reserved (scope-settled) streams against at-risk ones to spot reserved
 *  engineers that could be redeployed. Pure; callers supply per-stream forecast/runway
 *  figures. Engineer-equivalents use each stream's own perEngineerCap (freeze overrides
 *  can differ), so points are converted per-stream before summing. */
export function reservationBalance(streams: ReservationInput[]): ReservationBalance {
  const toEng = (pts: number, cap: number) => (cap > 0 ? pts / cap : 0);
  const over = streams
    .map((s) => ({ name: s.name, eng: toEng(s.overReservedPts, s.perEngineerCap) }))
    .filter((s) => s.eng > 0)
    .sort((a, b) => b.eng - a.eng);
  const short = streams
    .map((s) => ({ name: s.name, eng: s.atRisk ? toEng(Math.max(0, s.shortfallPts), s.perEngineerCap) : 0 }))
    .filter((s) => s.eng > 0)
    .sort((a, b) => b.eng - a.eng);
  const overReservedEngineers = over.reduce((a, s) => a + s.eng, 0);
  const shortEngineers = short.reduce((a, s) => a + s.eng, 0);
  const rebalanceable =
    overReservedEngineers >= RESERVATION_ENGINEER_TOLERANCE && shortEngineers >= RESERVATION_ENGINEER_TOLERANCE;
  const movable = Math.min(overReservedEngineers, shortEngineers);
  const summary = rebalanceable
    ? `~${movable.toFixed(1)} eng could shift from ${over.map((s) => s.name).join(', ')} (scope settled) to ${short.map((s) => s.name).join(', ')} (at risk)`
    : '';
  return {
    overReservedEngineers,
    shortEngineers,
    overReservedStreams: over.map((s) => s.name),
    shortStreams: short.map((s) => s.name),
    rebalanceable,
    summary,
  };
}

// ── Velocity attainment ─────────────────────────────────────────────────────
// As a release progresses, is the team actually delivering at its set velocity?
// This is a BACKWARD-looking question, the mirror of streamForecast: it measures
// elapsed sprints only. Each elapsed sprint compares points actually completed
// against that sprint's planned velocity (capacity-adjusted team velocity).

/** Sprints whose range has fully elapsed (endISO < today). ISO dates compare lexically. */
export const elapsedSprints = (release: Plan, today: string = todayISO()): Sprint[] =>
  release.sprints.filter((s) => s.endISO < today);

/**
 * Points an elapsed sprint delivered — the one definition both attainment and the
 * velocity suggestion read (they used to carry a copy each).
 *
 * From the sprint's closing reading when it has one: the points Complete in it as
 * last seen while the sprint ran (Sprint.closing). Otherwise from today's state —
 * Complete items assigned to the sprint now — which over-credits a sprint with work
 * finished after it ended wherever unfinished items stay put rather than roll
 * forward (every local release). `recorded` says which reading was used.
 */
export function deliveredPts(sprint: Sprint, items: WorkItem[]): { pts: number; recorded: boolean } {
  if (sprint.closing) {
    return {
      pts: sprint.closing.items.reduce((a, i) => (i.status === 'Complete' ? a + (i.points ?? 0) : a), 0),
      recorded: true,
    };
  }
  return { pts: sumPoints(items.filter((i) => i.sprintId === sprint.id && i.status === 'Complete')), recorded: false };
}

export interface SprintVelocity {
  sprint: Sprint;
  /** Capacity-adjusted planned velocity for the sprint. */
  planned: number;
  /** Points completed in the sprint — see {@link deliveredPts}. */
  actual: number;
  /** `actual` came from the sprint's closing reading rather than today's state. */
  recorded: boolean;
}

export interface VelocityAttainment {
  /** One entry per elapsed sprint, in release order. */
  perSprint: SprintVelocity[];
  totalPlanned: number;
  totalActual: number;
  /** totalActual / totalPlanned as a percentage; null when nothing to measure. */
  attainmentPct: number | null;
  /** 'none' until a sprint has elapsed; 'no-baseline' when sprints have elapsed but
   *  there's no planned total to measure against (team velocity unset — the default
   *  for connector releases); 'on-track' within tolerance of plan, else 'under'. */
  verdict: 'on-track' | 'under' | 'none' | 'no-baseline';
  /** Elapsed sprints whose `actual` is recorded rather than read from today. */
  recordedSprints: number;
}

/** Points delivered vs. planned across the release's elapsed sprints. `items` should
 *  be the release's work items. On-track means delivered ≥ 90% of planned. */
export function velocityAttainment(
  release: Plan,
  team: Roster | undefined,
  items: WorkItem[],
  today: string = todayISO(),
): VelocityAttainment {
  const perSprint: SprintVelocity[] = elapsedSprints(release, today).map((sprint) => {
    const delivered = deliveredPts(sprint, items);
    return {
      sprint,
      // Frozen baseline when the sprint has one, else live — so lowering the team
      // velocity can never improve a past sprint's attainment retroactively.
      planned: plannedVel(team, sprint),
      actual: delivered.pts,
      recorded: delivered.recorded,
    };
  });
  const totalPlanned = perSprint.reduce((a, s) => a + s.planned, 0);
  const totalActual = perSprint.reduce((a, s) => a + s.actual, 0);
  const attainmentPct = perSprint.length === 0 || totalPlanned === 0 ? null : Math.round((totalActual / totalPlanned) * 100);
  // Two distinct "can't measure" states share attainmentPct === null: no elapsed
  // sprints at all ('none') vs. elapsed sprints with no velocity baseline to compare
  // against ('no-baseline'). Callers surface very different copy for each.
  const verdict: VelocityAttainment['verdict'] =
    perSprint.length === 0 ? 'none' : totalPlanned === 0 ? 'no-baseline' : attainmentPct! >= 90 ? 'on-track' : 'under';
  return { perSprint, totalPlanned, totalActual, attainmentPct, verdict, recordedSprints: perSprint.filter((s) => s.recorded).length };
}

export interface VelocitySuggestion {
  /** Mean points delivered across the sampled recent elapsed sprints, rounded. */
  recentAvg: number;
  /** How many elapsed sprints fed the average (≤ the requested window). */
  sampleSize: number;
  /** The team's currently-set velocity, for comparison. */
  currentVelocity: number;
  /** recentAvg − currentVelocity (negative = delivering under the set velocity). */
  delta: number;
  /** True when the gap is material enough to suggest a change (|delta| ≥ threshold). */
  meaningful: boolean;
}

/**
 * Advisory velocity suggestion from recent delivery: the mean points actually
 * completed over the last `window` elapsed sprints, compared to the set velocity.
 * Returns null until at least one sprint has elapsed. Applying this (setting
 * `team.velocity = recentAvg`) is only safe because started sprints carry a frozen
 * `plannedVelocity` baseline — without that, changing the velocity would rewrite
 * the very attainment history this suggestion is derived from. See docs/metrics.md.
 */
export function velocitySuggestion(
  release: Plan,
  team: Roster | undefined,
  items: WorkItem[],
  window = 3,
  today: string = todayISO(),
): VelocitySuggestion | null {
  const elapsed = elapsedSprints(release, today);
  if (elapsed.length === 0) return null;
  const recent = elapsed.slice(-window);
  const actuals = recent.map((sp) => deliveredPts(sp, items).pts);
  const recentAvg = Math.round(actuals.reduce((a, n) => a + n, 0) / recent.length);
  const currentVelocity = team ? team.velocity : 0;
  const delta = recentAvg - currentVelocity;
  // Suggest a change only when the gap is both absolutely and relatively material,
  // to avoid nagging on noise. 3 pts or 15% of the current velocity, whichever is larger.
  const threshold = Math.max(3, Math.round(currentVelocity * 0.15));
  return { recentAvg, sampleSize: recent.length, currentVelocity, delta, meaningful: Math.abs(delta) >= threshold };
}

/**
 * Groups a flat list of items by work stream, preserving the release's stream
 * order. Items whose workStreamId is absent from the stream list (or null) are
 * collected into a trailing "unassigned" group. Groups with no items are
 * omitted entirely.
 */
export function groupItemsByStream(
  items: WorkItem[],
  workStreams: { id: string; name: string }[],
): Array<{ wsId: string | null; wsName: string | null; items: WorkItem[] }> {
  const groups: Array<{ wsId: string | null; wsName: string | null; items: WorkItem[] }> = [];
  const placed = new Set<string | null>();
  for (const ws of workStreams) {
    const its = items.filter((i) => i.workStreamId === ws.id);
    if (its.length) {
      groups.push({ wsId: ws.id, wsName: ws.name, items: its });
      placed.add(ws.id);
    }
  }
  const unassigned = items.filter((i) => !placed.has(i.workStreamId));
  if (unassigned.length) groups.push({ wsId: null, wsName: null, items: unassigned });
  return groups;
}
