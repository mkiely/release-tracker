// Executive-summary snapshot of a team's plan — a frozen, self-contained analysis
// carried entirely in a URL hash, viewable in the standalone summary page with no
// backend, no app state, and no connector knowledge.
//
// This is the inverse of sharePlan.ts. That link carries *inputs* (connector
// config + local metadata) and the recipient re-syncs to rehydrate live data. A
// snapshot instead carries *outputs*: the derivation results (capacity, velocity,
// per-stream status counts + health) precomputed at share time, because the
// recipient has no work items to run derivations over. Crucially it embeds status
// *counts*, never items — so a snapshot structurally cannot leak a work item's
// key, subject, or description. It works for local and connected plans alike.
//
// Payload: JSON → deflate → URL-safe string (see lib/urlCodec), carried in the URL
// *hash* (`#s=`) rather than a query param. The fragment is never sent to any host
// in a request, so the (potentially large) analysis blob never reaches a server even
// if the viewer is hosted somewhere with request logging.

import { planStartISO } from './plan';
import { slicePlan, windowSpan, workInFlightSpan, type PlanSpan } from './planWindow';
import { MAX_URL_LENGTH, decodeJson, encodeJson } from './urlCodec';
import type { HealthVerdict, RunwayVerdict, VelocityAttainment, VelocitySuggestion } from './derive';
import {
  blockedAge,
  capPct,
  effectiveStreamCodeFreeze,
  freezeSprintX,
  sprintEventChips,
  sprintVel,
  statusSegs,
  streamHealth,
  sumPoints,
  velocityAttainment,
  velocitySuggestion,
} from './derive';
import { assessRelease, assessStreams } from './streamAssessment';
import { segmentsOfItems, sprintIndex } from './streamTimeline';
import { sortStreams } from './streamOrder';
import { between, dOf, fmtShort, todayISO } from './dates';
import { carryOver, historicContention, readingsIncomplete, scopeChange, sprintInjection, sprintReview } from './sprintHistory';
import { recordedBurn, scopeChangeReadout } from './historyReadouts';
import type { EventImportance, Plan, StatusSeg, Roster, WorkItem } from '../types';

/** Hash-fragment key carrying an encoded snapshot payload (`…/summary.html#s=…`). */
export const SNAPSHOT_PARAM = 's';

/** Schema version for the snapshot payload, so a future shape change is detectable.
 *  v2 adds the release `capacity` block and per-stream `doneItems`; v3 adds
 *  `contributingMembers` and a per-capacity-row `verdict`; v5 adds per-stream
 *  `externalUrl` (connector deep link); v6 adds the `wholeRelease` block; v7 adds
 *  `freezeISO` / `unassigned` and a single-range `span`; v8 replaces `span` with
 *  `segments`, one per unbroken run of work; v9 adds per-stream `openCount` /
 *  `unpointedCount` and the `overall.unpointed` roll-up; v10 adds the recorded sprint
 *  history — the `history` block, per-stream `burn.actual`, and `recorded`/`contributing`
 *  on `wholeRelease.perSprint`; v11 adds the `blocked` tally; v12 is a TEAM's plan
 *  over a span (`span`: the work in flight, or the plan screen's window), and the
 *  `wholeRelease` headline reads the busiest sprint; v13 adds an event's `endISO` and
 *  `importance` (its `dateISO` is the span's first day). Older payloads still decode —
 *  the viewer guards the added fields and defaults them. */
export const SNAPSHOT_VERSION = 13;

/** One recorded reading on a stream's burn line: [x, remaining, scope, hollow]. `x` is
 *  the fractional sprint position (freezeSprintX's axis); hollow is 1 for a late or
 *  stale reading. A tuple, like `segments`, because the payload rides in a URL. */
export type SnapshotBurnPoint = [number, number, number, 0 | 1];

/** One sprint's recorded review, index-aligned with `sprints`: [committed,
 *  committedCompleted, added, removed, completed, unfinished, incomplete] in points,
 *  the last 1 when a reading was late or stale. null = never observed (or not started).
 *  Whether the sprint is final comes from `sprints[i].isPast`. */
export type SnapshotReview = [number, number, number, number, number, number, 0 | 1] | null;

/** One sprint's precomputed row in a snapshot. */
export interface SnapshotSprint {
  name: string;
  startISO: string;
  endISO: string;
  /** Pre-formatted date range for display (recipient has no locale context to match). */
  dateRange: string;
  isActive: boolean;
  isPast: boolean;
  /** Capacity-adjusted planned velocity (points). */
  vel: number;
  /** Points planned into the sprint. */
  planned: number;
  /** Points completed in the sprint (meaningful once past). */
  donePts: number;
  daysOff: number;
  /** Effective capacity after days off, 0–100 (100 when no days off). Spelled out in
   *  the viewer so the reduction isn't inferred from the abbreviated day count. */
  capacityPct: number;
  itemCount: number;
  /** `dateISO` is the first day; `endISO` and `importance` are absent before v13,
   *  which read as a one-day event at normal importance. */
  events: { label: string; dateISO: string; endISO?: string; importance?: EventImportance; critical: boolean }[];
}

/** One work stream's precomputed row in a snapshot. Carries status *counts*, never
 *  items — the structural guarantee that no work-item detail travels. */
export interface SnapshotStream {
  name: string;
  /** Connector deep link to this stream in the external system, or null for local
   *  streams / non-connector releases. Rendered as an external-link on the name.
   *  Absent on pre-v5 payloads — the viewer guards it. */
  externalUrl: string | null;
  itemCount: number;
  /** Completed work items (open = itemCount − doneItems). */
  doneItems: number;
  totalPts: number;
  donePts: number;
  pct: number;
  /** Per-status counts for the segmented bar (no item identity). */
  segs: StatusSeg[];
  /** Points per sprint across the release, for the trend sparkline. */
  series: number[];
  engineersRequired: number | null;
  /**
   * The timeline's bars: one per unbroken run of sprints holding this stream's work,
   * as `[startIdx, endIdx, pts, donePts]` into `sprints`. Empty when nothing of the
   * stream is in a sprint.
   *
   * Indices rather than dates, because the payload rides a length-capped URL and the
   * sprints they index are already in it. It could ALMOST be derived from `series`
   * (the non-zero runs), which is why it isn't obvious it needs to be here: `series`
   * is points per sprint, so a run of entirely unestimated items is all zeroes and
   * would silently lose its bar. Absent on pre-v8 payloads, which carried a single
   * `span` instead — the viewer hides the timeline rather than guessing.
   */
  segments?: [number, number, number, number][];
  /** This stream's effective code freeze (its own override, or the release's) — the
   *  tick on its timeline bar. Absent on pre-v7 payloads. */
  freezeISO?: string;
  /** Marks the Unassigned bucket, which is a catch-all and not a work stream. The
   *  timeline skips it; the status cards still show it. Absent on every real stream
   *  (and on pre-v7 payloads), so it costs nothing in the URL. */
  unassigned?: true;
  /** Open (not-Complete) items, and how many of them carry no points. Absent on
   *  pre-v9 payloads, which the viewer reads as "nothing to flag". */
  openCount?: number;
  unpointedCount?: number;
  /** Forward capacity-fit verdict + its plain-language "why". */
  forecast: { verdict: HealthVerdict; summary: string };
  /** Planning-runway verdict + alarm + "why". */
  runway: { verdict: RunwayVerdict; alarm: boolean; summary: string };
  /** Precomputed StreamBurnChart props, or null when the stream can't be forecast
   *  (no engineer count or no estimated work). */
  burn: {
    series: number[];
    firstRemainingIndex: number;
    freezeX: number;
    activeIndex: number;
    remainingPts: number;
    effectiveCap: number;
    tone: 'ok' | 'risk';
    /** v10: remaining work as recorded; null entries break the line at an unobserved
     *  sprint. Absent on older payloads and when nothing was recorded. */
    actual?: (SnapshotBurnPoint | null)[];
  } | null;
}

/** The decoded contents of a snapshot link: a self-contained, frozen analysis of a
 *  release with no work-item detail. */
export interface SnapshotPayload {
  v: number;
  /** Durable per-release id (= release.id). Keys the recipient's local library so a
   *  fresher share of the same release updates the remembered copy in place. */
  summaryId: string;
  /** When this snapshot was built. Drives the library's fresher-wins upsert. */
  generatedAtISO: string;
  name: string;
  teamName: string | null;
  dateRange: string;
  /** v12: which sprints this summary covers. 'work' is the work in flight; 'window'
   *  is the plan screen's window, used when the work in flight didn't fit a link —
   *  `workStartISO` then says where the work in flight actually began. Absent before
   *  v12, when a summary covered its release's whole calendar. */
  span?: { kind: PlanSpan['kind']; startISO: string; endISO: string; workStartISO?: string };
  connectorLabel: string | null;
  /** Names of the team's contributing members (nonContributing excluded), for the
   *  comma-delimited roster shown up top. Empty when the release has no bound team. */
  contributingMembers: string[];
  overall: {
    totalItems: number;
    totalPts: number;
    donePts: number;
    /** Points-based completion across the whole release, 0–100. */
    completionPct: number;
    teamVelocity: number;
    contributingCount: number;
    engineersRequiredTotal: number;
    overAllocated: boolean;
    runwayAlarmCount: number;
    /** Open items awaiting an estimate across the shared streams, and how many streams
     *  hold any. Absent on pre-v9 payloads. */
    unpointed?: { items: number; streams: number };
  };
  /** Release-level capacity analysis — the highest-level insight, shown first.
   *  Mirrors the app's Capacity metric: how the streams with remaining work
   *  collectively demand engineers against the team's contributing headcount, and
   *  (when over-allocated) how each stream's effective staffing is scaled down. */
  capacity: {
    contributingCount: number;
    totalRequired: number;
    overAllocated: boolean;
    /** contention.scale — the fraction each over-allocated stream is staffed at. */
    scale: number;
    /** totalRequired − contributingCount when over (0 otherwise). */
    over: number;
    /** contributingCount − totalRequired when within capacity (0 otherwise). */
    headroom: number;
    remainingSprintCount: number;
    /** The contending streams: those with a configured engineer count and work left. */
    activeStreams: {
      name: string;
      engineersRequired: number;
      remainingPts: number;
      /** engineersRequired × scale — realistic staffing under contention. */
      effectiveEngineers: number;
      /** Forward capacity-fit verdict, so the highest-visibility capacity rows carry
       *  the same at-risk/on-track chip as the status cards below. */
      verdict: HealthVerdict;
    }[];
  };
  /** Whole-release (retrospective) analysis — the completion-invariant counterpart to
   *  `capacity` above, which reads remaining work against remaining sprints and so
   *  improves as streams finish. See the ReleaseLedger comment in derive.ts for what
   *  this reading can claim.
   *
   *  Optional **because pre-v6 payloads genuinely lack it** — a snapshot decoded from
   *  an older link, or one already sitting in a recipient's local library, has no such
   *  block. Typing it optional makes the viewer's guard a compiler obligation rather
   *  than a convention (`capacity` is the cautionary example: required in the type,
   *  yet still absent from pre-v2 payloads and guarded by hand). */
  wholeRelease?: {
    contributingCount: number;
    /** Engineers reserved in the busiest sprint, by the streams holding work in it —
     *  complete ones included, which is what makes it immune to completion. Before
     *  v12, a sum over every stream that carried work. */
    totalRequired: number;
    /** v12: the busiest sprint's name. */
    peakSprint?: string;
    overAllocated: boolean;
    /** totalRequired − contributingCount when over (0 otherwise). */
    over: number;
    /** contributingCount − totalRequired when within capacity (0 otherwise). */
    headroom: number;
    /** Engineers reserved, in the busiest sprint, by streams held back from a scoped
     *  share. Contention is a whole-team figure, so on a filtered share the headline
     *  can exceed the rows listed below it; this is what reconciles the two. 0 on an
     *  unscoped share. */
    outOfScopeRequired: number;
    /** Capacity the release had in total: Σ planned velocity over every sprint
     *  starting on/before the freeze, prorated at it. Started sprints contribute
     *  their frozen baseline, so this is not a today-rewrite. */
    totalCap: number;
    sprintCount: number;
    /** Points across every item in the release, and the completed portion. */
    totalPts: number;
    donePts: number;
    overCommitted: boolean;
    /** totalPts − totalCap, signed: positive is over-commitment, negative headroom. */
    scopeGap: number;
    /** Sprints whose reservations exceeded the team, over those that can be judged
     *  (idle sprints excluded) — the "overbooked in N of M sprints" reading. */
    overbookedSprints: number;
    judgedSprints: number;
    /** The allocation strip, **index-aligned with `sprints` above** rather than
     *  repeating each sprint's name — both are one entry per release sprint, in
     *  order. Kept lean because the payload rides in a length-capped URL. */
    perSprint: {
      totalRequired: number;
      streamCount: number;
      overAllocated: boolean;
      idle: boolean;
      /** v10: judged from the sprint's own reading rather than today's plan. Opt-in on
       *  purpose — every pre-v10 entry was a final-plan reading, and an absent flag must
       *  keep reading that way. */
      recorded?: true;
      /** v10, recorded entries only: the roster that reading measured against. */
      contributing?: number;
    }[];
    /** Reservation vs. what the scope turned out to need, per stream. Narrowed to the
     *  shared subset like every other per-stream section; `outOfScopeRequired` above
     *  accounts for what that narrowing hides. */
    streams: { name: string; engineersRequired: number | null; engineersImplied: number; totalPts: number }[];
  };
  velocity: {
    verdict: VelocityAttainment['verdict'];
    totalPlanned: number;
    totalActual: number;
    attainmentPct: number | null;
    /** Delivered-vs-planned per elapsed sprint, for the velocity trend chart. */
    series: { label: string; planned: number; actual: number }[];
    /** Recommended velocity change from recent delivery, or null when no sprint has
     *  elapsed. The viewer surfaces it read-only (it can't mutate the team). */
    suggestion: VelocitySuggestion | null;
  };
  sprints: SnapshotSprint[];
  streams: SnapshotStream[];
  /**
   * v10: what was recorded while the release ran (Sprint.opening/closing). Counts and
   * points only — like the rest of the snapshot it carries no item keys or subjects,
   * which is why carry-over is a tally here rather than the app's list. Absent on older
   * payloads, and when no sprint has been observed.
   */
  /** v11: items Blocked now, by how long they have been seen blocked — a tally, no
   *  keys. Scoped like the headline completion figure. Absent when nothing is. */
  blocked?: { items: number; long: number; longestDays: number | null };
  history?: {
    reviews: SnapshotReview[];
    /** The History tab's three statements, pre-worded: growth after a stream declared
     *  its scope settled, work pulled into running sprints, and planning progress.
     *  Narrowed to the shared streams, since the growth line names them. */
    scope: { since: string; growth: string; injection: string | null; planning: string | null };
    /** Still-open items that ended a sprint unfinished, in the shared streams. */
    carryOver: { items: number; pts: number; chronic: number };
  };
}

/** Options for {@link buildSnapshot}. `connectorLabel` is passed in (rather than
 *  imported) so this module stays free of the sync layer and safe to import into
 *  the standalone viewer bundle. `now` is injectable for deterministic tests. */
export interface BuildSnapshotOptions {
  connectorLabel?: string | null;
  now?: string;
  /** Restrict the snapshot to these work-stream ids — the release view's active
   *  stream facets (build + connector-declared), mirroring what {@link planToTSV}
   *  does for the export. Streams outside the set are dropped from the per-stream
   *  sections, the capacity/contention math, and the release-level completion
   *  rollup, so the summary reflects exactly what's on screen. Team-level metrics
   *  (sprint capacity/velocity, velocity attainment) stay unfiltered. Null/undefined
   *  = every stream. The Unassigned bucket is never stream-filtered. */
  visibleStreamIds?: ReadonlySet<string> | null;
  /** The sprints and streams to cover (lib/planWindow). Sprint-indexed figures —
   *  the sprint table, series, timeline, burn lines, velocity, history and the
   *  retrospective — read only the span's sprints; streams outside it are dropped
   *  like a share scope drops them. Forecasts still read the whole plan: they look
   *  forward from today, whatever the summary shows. Absent: the whole calendar. */
  span?: PlanSpan | null;
  /** With a 'window' span: where the work in flight began, for the viewer to say. */
  workStartISO?: string;
}

/** Remove streamForecast's trailing "· team overbooked [dates] (N req / M avail)" clause.
 *  The release capacity section states the over-allocation once, so repeating it on
 *  every stream's why-line is redundant. Matches the exact suffix derive.ts appends. */
function stripOverbook(summary: string): string {
  return summary.replace(/\s*·\s*team overbooked[^(·]*\([^)]*\)\s*$/, '');
}

/** Likewise the "· N open items not yet pointed" clause: the status card states it on
 *  its own line, with the share of open items, so the why-list needn't repeat it. */
const stripUnpointed = (summary: string): string => summary.replace(/\s*·\s*\d+ open items? not yet pointed/, '');

/**
 * Build a frozen executive-summary snapshot from a team's plan. Runs the same
 * derivations the plan screens use, then serializes their *outputs*. Unlike
 * sharePlan, this works for local plans too — the snapshot is self-contained
 * and never re-syncs.
 *
 * `items` should be the team's work items; `team` the team itself (for capacity
 * and velocity). Pure and store-free.
 */
export function buildSnapshot(
  plan: Plan,
  team: Roster | undefined,
  items: WorkItem[],
  opts: BuildSnapshotOptions = {},
): SnapshotPayload {
  const today = opts.now ?? todayISO();
  const span = opts.span ?? null;
  // `release` is what the summary SHOWS: the span's sprints. `plan` stays whole for
  // the forward assessment, which must see every sprint still to come.
  const release = span ? slicePlan(plan, span) : plan;
  // Compute the active sprint from `today` directly (activeSprint() reads the real
  // clock and isn't injectable) so the snapshot is deterministic and testable.
  const active = release.sprints.find((sp) => between(today, sp.startISO, sp.endISO)) ?? null;
  const last = release.sprints.length ? release.sprints[release.sprints.length - 1] : null;

  const startISO = planStartISO(release);
  const dateRange = last
    ? `${fmtShort(startISO)} – ${fmtShort(last.endISO)}, ${dOf(last.endISO).getFullYear()}`
    : `${fmtShort(startISO)}, ${dOf(startISO).getFullYear()}`;

  // Active stream facets (build + connector-declared): drop hidden streams from the
  // per-stream sections and the contention math, exactly as the TSV export does.
  // A span narrows streams exactly as a share scope does, so the two intersect.
  const visible = narrow(opts.visibleStreamIds ?? null, span ? new Set(span.streamIds) : null);
  const streams = sortStreams(release.workStreams.filter((ws) => !visible || visible.has(ws.id)));
  // Unassigned = no stream, as selUnassignedItems has it since team sync.
  const unassigned = items.filter((i) => i.workStreamId === null);

  // The sprint table below is deliberately NOT scoped — it describes the release, not
  // the share, so a scoped summary still reports the sprint the team actually ran.
  // Muted streams are the exception: their points are not this team's work, so a
  // "planned" figure inflated by an abandoned stream's tickets misreports the sprint,
  // which is the whole reason the flag exists (see WorkStream.muted). Computed here
  // rather than leaned on `visible` — scopeStreamIds already subtracts muted from
  // every scope, but these rows ignore the scope by design and must hold even when a
  // caller passes none. planToTSV does exactly this, for exactly this reason.
  const mutedStreamIds = new Set(release.workStreams.filter((ws) => ws.muted).map((ws) => ws.id));
  const countedItems = mutedStreamIds.size
    ? items.filter((i) => i.workStreamId == null || !mutedStreamIds.has(i.workStreamId))
    : items;

  // Points-per-sprint series for each stream (and the unassigned bucket), sliced
  // by sprint id — the trend sparkline / burn input.
  const seriesFor = (pred: (i: WorkItem) => boolean): number[] =>
    release.sprints.map((sp) => sumPoints(items.filter((i) => pred(i) && i.sprintId === sp.id)));
  const streamSeries = new Map<string, number[]>(streams.map((ws) => [ws.id, seriesFor((i) => i.workStreamId === ws.id)]));
  const unassignedIds = new Set(unassigned.map((i) => i.id));
  const unassignedSeries = seriesFor((i) => unassignedIds.has(i.id));

  // ── Sprints ────────────────────────────────────────────────────────────
  const sprints: SnapshotSprint[] = release.sprints.map((sp) => {
    const spItems = countedItems.filter((i) => i.sprintId === sp.id);
    const isActive = !!active && active.id === sp.id;
    return {
      name: sp.name,
      startISO: sp.startISO,
      endISO: sp.endISO,
      dateRange: `${fmtShort(sp.startISO)} – ${fmtShort(sp.endISO)}`,
      isActive,
      isPast: sp.endISO < today && !isActive,
      vel: sprintVel(team, sp, sp.daysOff),
      planned: sumPoints(spItems),
      donePts: sumPoints(spItems.filter((i) => i.status === 'Complete')),
      daysOff: sp.daysOff,
      capacityPct: Math.round(capPct(team, sp, sp.daysOff) * 100),
      itemCount: spItems.length,
      events: sprintEventChips(release, sp).map((e) => ({
        label: e.label,
        dateISO: e.startISO,
        endISO: e.endISO,
        importance: e.importance ?? 'normal',
        critical: !!e.critical,
      })),
    };
  });

  // ── Streams (+ unassigned bucket) ────────────────────────────────────────
  // Assessed over every stream in the release, then narrowed to the shared subset:
  // contention measures the whole team's allocation, so a share scope that omits
  // streams must not make the remaining ones look less contended than they are.
  const { ctx, contention, byId } = assessStreams(plan, team, items, { today, unassignedItems: unassigned });
  const computed = [
    ...streams.map((ws) => ({ ...byId.get(ws.id)!, series: streamSeries.get(ws.id) ?? [] })),
    ...(unassigned.length > 0 ? [{ ...byId.get(null)!, series: unassignedSeries }] : []),
  ];

  const firstRemainingIndex = release.sprints.findIndex((sp) => sp.endISO >= today);
  const activeIndex = release.sprints.findIndex((sp) => between(today, sp.startISO, sp.endISO));
  const friClamped = firstRemainingIndex < 0 ? release.sprints.length : firstRemainingIndex;

  const sprintIdxById = sprintIndex(release.sprints);

  // Recorded burn points, in the payload's tuple form. Spread into `burn` so a stream
  // with no record carries no `actual` key at all rather than an empty array.
  const actualFor = (wsId: string | null): { actual?: (SnapshotBurnPoint | null)[] } => {
    const pts = recordedBurn(release, wsId ?? undefined, today);
    if (wsId === null || pts.length === 0) return {};
    return {
      actual: pts.map((p) => (p ? [Math.round(p.x * 100) / 100, p.pts, p.scope, p.hollow ? 1 : 0] : null)),
    };
  };

  const outStreams: SnapshotStream[] = computed.map(({ ws, items: streamItems, series, health, forecast, runway }) => {
    const canForecast = (ws ? ws.engineersRequired : null) != null && health.totalPts > 0;
    return {
      name: ws ? ws.name : 'Unassigned',
      externalUrl: ws ? ws.externalUrl : null,
      segments: segmentsOfItems(streamItems, sprintIdxById).map(
        (s) => [s.startIdx, s.endIdx, s.pts, s.donePts] as [number, number, number, number],
      ),
      freezeISO: effectiveStreamCodeFreeze(release, ws),
      ...(ws ? {} : { unassigned: true as const }),
      itemCount: streamItems.length,
      openCount: health.openCount,
      unpointedCount: health.unpointedCount,
      doneItems: streamItems.filter((i) => i.status === 'Complete').length,
      totalPts: health.totalPts,
      donePts: health.donePts,
      pct: health.pct,
      segs: statusSegs(streamItems),
      series,
      engineersRequired: ws ? ws.engineersRequired : null,
      // The over-allocation is stated once, up front, in the release capacity section —
      // strip the per-stream "· team overbooked (…)" restatement so it isn't repeated
      // on every card.
      forecast: { verdict: forecast.verdict, summary: stripUnpointed(stripOverbook(forecast.summary)) },
      runway: { verdict: runway.verdict, alarm: runway.alarm, summary: runway.summary },
      burn: canForecast
        ? {
            series,
            firstRemainingIndex: friClamped,
            freezeX: freezeSprintX(release.sprints, effectiveStreamCodeFreeze(release, ws)),
            activeIndex,
            remainingPts: health.remainingPts,
            effectiveCap: forecast.effectiveCap,
            // Only the at-risk verdict reads as risk tone (mirrors verdictVars).
            tone: forecast.verdict === 'at-risk' ? 'risk' : 'ok',
            ...actualFor(ws ? ws.id : null),
          }
        : null,
    };
  });

  // ── Release-level rollups ────────────────────────────────────────────────
  // Completion is scoped to the visible streams (+ the never-filtered Unassigned
  // bucket) so the headline agrees with the streams shown. Velocity below stays
  // team-level and unfiltered — it measures the team's throughput, not a stream.
  // From countedItems, not items: with no scope passed, `visible` is null and a muted
  // stream's points would otherwise walk back into the headline they were just taken out of.
  const scopedItems = visible
    ? countedItems.filter((i) => i.workStreamId === null || visible.has(i.workStreamId))
    : countedItems;
  const releaseHealth = streamHealth(scopedItems);
  const velocity = velocityAttainment(release, team, items, today);
  const runwayAlarmCount = outStreams.filter((s) => s.runway.alarm).length;

  // Contending streams: those with a configured engineer count and work remaining —
  // exactly the ones that feed the contention above. effectiveEngineers is the
  // stream's own scale-down, over the sprints it works in (forwardContention); verdict is the same chip the
  // status card shows, surfaced here for the above-the-fold capacity table.
  const activeStreams = computed
    .filter((c) => c.ws && c.ws.engineersRequired != null && c.health.remainingPts > 0)
    .map((c) => ({
      name: c.ws!.name,
      engineersRequired: c.ws!.engineersRequired!,
      remainingPts: c.health.remainingPts,
      effectiveEngineers: Math.round(c.forecast.effectiveEngineers * 10) / 10,
      verdict: c.forecast.verdict,
    }))
    .sort((a, b) => b.engineersRequired - a.engineersRequired);
  const over = Math.max(0, contention.totalRequired - ctx.contributingCount);
  const headroom = Math.max(0, ctx.contributingCount - contention.totalRequired);
  const contributingMembers = team ? team.members.filter((m) => !m.nonContributing).map((m) => m.name) : [];

  // ── Across these sprints (retrospective) ─────────────────────────────────
  // Assessed over every stream, never the share scope: this reading's whole claim is
  // that nothing has been left out of it, and a scoped assessment would understate
  // contention exactly as it would in `capacity` above. It does read only the span's
  // sprints, and so only the work scheduled in them: total scope against the
  // capacity of those sprints. The per-stream rows are narrowed to what's shared, so
  // `outOfScopeRequired` carries what that narrowing hides in the busiest sprint.
  const shownSprintIds = new Set(release.sprints.map((sp) => sp.id));
  const retroItems = span ? items.filter((i) => i.sprintId != null && shownSprintIds.has(i.sprintId)) : items;
  const retro = assessRelease(release, team, retroItems);
  const visibleRetro = retro.streams.filter((s) => !visible || visible.has(s.ws.id));
  const peakId = retro.peakSprint?.id;
  const inPeak = new Set(retroItems.filter((i) => peakId != null && i.sprintId === peakId).map((i) => i.workStreamId));
  const outOfScopeRequired = retro.streams
    .filter((s) => (visible ? !visible.has(s.ws.id) : false) && s.engineersRequired != null && inPeak.has(s.ws.id))
    .reduce((a, s) => a + (s.engineersRequired ?? 0), 0);
  const historic = historicContention(release, retro);
  const retroOver = Math.max(0, retro.contention.totalRequired - retro.ledger.contributingCount);
  const retroHeadroom = Math.max(0, retro.ledger.contributingCount - retro.contention.totalRequired);

  return {
    v: SNAPSHOT_VERSION,
    summaryId: release.id,
    generatedAtISO: opts.now ? `${opts.now}T00:00:00.000Z` : new Date().toISOString(),
    name: release.name,
    teamName: team ? team.name : null,
    dateRange,
    ...(span && release.sprints.length
      ? {
          span: {
            kind: span.kind,
            startISO: release.sprints[0].startISO,
            endISO: release.sprints[release.sprints.length - 1].endISO,
            ...(opts.workStartISO ? { workStartISO: opts.workStartISO } : {}),
          },
        }
      : {}),
    connectorLabel: opts.connectorLabel ?? null,
    contributingMembers,
    overall: {
      totalItems: scopedItems.length,
      totalPts: releaseHealth.totalPts,
      donePts: releaseHealth.donePts,
      completionPct: releaseHealth.pct,
      teamVelocity: team ? team.velocity : 0,
      contributingCount: ctx.contributingCount,
      engineersRequiredTotal: contention.totalRequired,
      overAllocated: contention.overAllocated,
      runwayAlarmCount,
      // Summed from the streams the viewer lists, so the headline reconciles with its
      // own cards.
      unpointed: {
        items: outStreams.reduce((a, s) => a + (s.unpointedCount ?? 0), 0),
        streams: outStreams.filter((s) => (s.unpointedCount ?? 0) > 0).length,
      },
    },
    capacity: {
      contributingCount: ctx.contributingCount,
      totalRequired: contention.totalRequired,
      overAllocated: contention.overAllocated,
      scale: contention.scale,
      over,
      headroom,
      remainingSprintCount: ctx.remainingSprintCount,
      activeStreams,
    },
    wholeRelease: {
      contributingCount: retro.ledger.contributingCount,
      totalRequired: retro.contention.totalRequired,
      ...(retro.peakSprint ? { peakSprint: retro.peakSprint.name } : {}),
      overAllocated: retro.contention.overAllocated,
      over: retroOver,
      headroom: retroHeadroom,
      outOfScopeRequired,
      totalCap: Math.round(retro.ledger.totalCap),
      sprintCount: retro.ledger.sprintCount,
      totalPts: retro.totalPts,
      donePts: retro.donePts,
      overCommitted: retro.overCommitted,
      scopeGap: retro.totalPts - Math.round(retro.ledger.totalCap),
      // From the record where one exists, as the app's Whole release strip reads it.
      overbookedSprints: historic.overbookedSprints,
      judgedSprints: historic.judgedSprints,
      perSprint: historic.perSprint.map((s) => ({
        totalRequired: s.contention.totalRequired,
        streamCount: s.streamCount,
        overAllocated: s.contention.overAllocated,
        idle: s.idle,
        ...(s.source === 'recorded' ? { recorded: true as const, contributing: s.contributingCount } : {}),
      })),
      streams: visibleRetro
        .filter((s) => s.totalPts > 0)
        .map((s) => ({
          name: s.ws.name,
          engineersRequired: s.engineersRequired,
          // One decimal is all the viewer renders; carrying full float precision
          // would spend payload bytes on digits nothing displays.
          engineersImplied: Math.round(s.engineersImplied * 10) / 10,
          totalPts: s.totalPts,
        }))
        .sort((a, b) => b.totalPts - a.totalPts),
    },
    velocity: {
      verdict: velocity.verdict,
      totalPlanned: velocity.totalPlanned,
      totalActual: velocity.totalActual,
      attainmentPct: velocity.attainmentPct,
      series: velocity.perSprint.map((s) => ({
        label: s.sprint.name.replace(/^Sprint\s*/i, 'S'),
        planned: s.planned,
        actual: s.actual,
      })),
      suggestion: velocitySuggestion(release, team, items, 3, today),
    },
    sprints,
    streams: outStreams,
    ...blockedTally(scopedItems, today),
    ...historyBlock(release, items, visible, today),
  };
}

/** Both narrowings at once: a stream shows when every one that is set includes it. */
function narrow(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): ReadonlySet<string> | null {
  if (!a) return b;
  if (!b) return a;
  return new Set([...a].filter((id) => b.has(id)));
}

/** The v11 `blocked` tally, or nothing when no item is Blocked. Items Blocked but not
 *  yet seen so count, with no age. */
function blockedTally(items: WorkItem[], today: string): { blocked?: NonNullable<SnapshotPayload['blocked']> } {
  const blocked = items.filter((i) => i.status === 'Blocked');
  if (blocked.length === 0) return {};
  const ages = blocked.flatMap((i) => {
    const a = blockedAge(i, today);
    return a ? [a] : [];
  });
  return {
    blocked: {
      items: blocked.length,
      long: ages.filter((a) => a.long).length,
      longestDays: ages.length ? Math.max(...ages.map((a) => a.days)) : null,
    },
  };
}

/** The v10 `history` block, or nothing when no sprint has been observed. Reviews
 *  describe the team's sprints and so ignore the share scope, like the sprint table;
 *  scope and carry-over name or count streams, so they are narrowed to it. */
function historyBlock(
  release: Plan,
  items: WorkItem[],
  visible: ReadonlySet<string> | null,
  today: string,
): { history?: NonNullable<SnapshotPayload['history']> } {
  const scope = scopeChangeReadout(release, scopeChange(release, visible), sprintInjection(release, today));
  if (!scope) return {};
  const inScope = (id: string | null) => !visible || id === null || visible.has(id);
  const carried = carryOver(release, items, today).filter((c) => inScope(c.workStreamId));
  return {
    history: {
      reviews: release.sprints.map((sp): SnapshotReview => {
        const r = sprintReview(release, sp, today);
        if (!r) return null;
        const { pts } = r;
        return [pts.committed, pts.committedCompleted, pts.added, pts.removed, pts.completed, pts.unfinished, readingsIncomplete(sp, today) ? 1 : 0];
      }),
      scope,
      carryOver: {
        items: carried.length,
        pts: carried.reduce((a, c) => a + (c.points ?? 0), 0),
        chronic: carried.filter((c) => c.chronic).length,
      },
    },
  };
}

/** Compress + URL-safe-encode a payload into the value for the `#s=` fragment. */
export function encodeSnapshot(payload: SnapshotPayload): Promise<string> {
  return encodeJson(payload);
}

/** Decode + decompress an `#s=` value back into a payload. Returns null if the value
 *  is malformed, truncated, or not a recognized snapshot payload. */
export async function decodeSnapshot(encoded: string): Promise<SnapshotPayload | null> {
  const p = await decodeJson<Partial<SnapshotPayload>>(encoded);
  if (
    typeof p !== 'object' || p === null ||
    typeof p.summaryId !== 'string' ||
    typeof p.generatedAtISO !== 'string' ||
    typeof p.name !== 'string' ||
    !p.overall || typeof p.overall !== 'object' ||
    !Array.isArray(p.sprints) || !Array.isArray(p.streams)
  ) {
    return null;
  }
  return p as SnapshotPayload;
}

/** Result of attempting to build a snapshot link. On `too-long`, the raw `encoded`
 *  value is still returned so the caller can offer it via the viewer's manual paste
 *  loader (which accepts a bare encoded value) rather than a copy-pasteable URL. */
export type SnapshotLinkResult =
  | { ok: true; url: string; payload: SnapshotPayload }
  | { ok: false; reason: 'too-long'; length: number; encoded: string };

/**
 * Build the absolute summary-viewer URL for a release. `base` is the published
 * viewer origin+path (e.g. `https://user.github.io/release-tracker`); the payload
 * rides in the hash. Reports `too-long` (with the encoded value) rather than
 * producing a truncatable link.
 */
export async function buildSnapshotUrl(
  plan: Plan,
  team: Roster | undefined,
  items: WorkItem[],
  base: string,
  opts: Omit<BuildSnapshotOptions, 'span' | 'workStartISO'> & {
    /** The plan screen's window (Settings, "Ended sprints in view") — the fallback. */
    keepEnded: number;
  },
): Promise<SnapshotLinkResult> {
  const { keepEnded, ...rest } = opts;
  const today = rest.now ?? todayISO();
  const trimmed = base.replace(/\/+$/, '');
  const build = async (span: PlanSpan, workStartISO?: string) => {
    const payload = buildSnapshot(plan, team, items, { ...rest, span, workStartISO });
    const encoded = await encodeSnapshot(payload);
    return { payload, encoded, url: `${trimmed}/summary.html#${SNAPSHOT_PARAM}=${encoded}` };
  };
  // The work in flight first. A long-running stream can stretch it past what a link
  // carries; then the plan screen's window, which says where the work began.
  const work = workInFlightSpan(plan, items, today);
  if (work) {
    const built = await build(work);
    if (built.url.length <= MAX_URL_LENGTH) return { ok: true, url: built.url, payload: built.payload };
  }
  const workStartISO = work ? plan.sprints[work.startIndex]?.startISO : undefined;
  const built = await build(windowSpan(plan, items, today, keepEnded), workStartISO);
  if (built.url.length > MAX_URL_LENGTH) return { ok: false, reason: 'too-long', length: built.url.length, encoded: built.encoded };
  return { ok: true, url: built.url, payload: built.payload };
}
