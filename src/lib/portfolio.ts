// The portfolio: every release on one screen, for the person reporting up across
// several teams.
//
// A digest is deliberately built from the same functions each release's own screens
// use — assessStreams for the verdicts, assessRelease + historicContention for "N of
// M sprints overbooked", the sprint reviews, velocity attainment, scope change,
// carry-over and blocked age. Nothing here computes a figure of its own, so the
// portfolio can never disagree with the release it summarises; it only chooses
// which figures sit side by side.
//
// Pure, like derive.ts: `today` is a parameter.

import { planStartISO } from './plan';
import type { AppState, Plan, Roster, WorkItem } from '../types';
import type { HealthVerdict, VelocityAttainment } from './derive';
import { blockedAge, effectiveCodeFreeze, streamHealth, velocityAttainment } from './derive';
import { assessRelease, assessStreams } from './streamAssessment';
import { carryOver, historicContention, scopeChange, sprintReview } from './sprintHistory';
import { sortStreams } from './streamOrder';
import { todayISO } from './dates';
import { hasPlan, planOf } from './plan';

/** A reason a release needs a look, in the order a reader would raise them. */
export type Attention = 'at-risk' | 'missed-target' | 'overbooked' | 'velocity-under' | 'chronic-carry-over' | 'long-blocked' | 'grew';

export interface ReleaseDigest {
  releaseId: string;
  name: string;
  teamId: string;
  teamName: string | null;
  startISO: string;
  /** The last sprint's end; null for a release with no sprints. */
  endISO: string | null;
  freezeISO: string;
  /** The sprint underway, by name. */
  activeSprint: string | null;
  /** Finished: every sprint has ended. Listed after the live ones. */
  finished: boolean;
  /** Muted streams out, the no-stream bucket in — as the release's own headline. */
  totalPts: number;
  donePts: number;
  completionPct: number;
  /** Every counted stream with its forecast verdict, in the release's stream order. */
  streams: { id: string; name: string; verdict: HealthVerdict }[];
  atRisk: number;
  /** The team is over-allocated on what is left (the Capacity tab's reading). */
  overbookedNow: boolean;
  /** Overbooked sprints over judged ones, recorded where a record exists. */
  overbooked: { sprints: number; judged: number; recorded: number };
  /** The last ended, observed sprint's commitment met, and the points-weighted mean
   *  across every ended, observed sprint. Nulls when none was observed. */
  commitment: { lastPct: number | null; lastSprint: string | null; meanPct: number | null; observed: number };
  velocity: { pct: number | null; verdict: VelocityAttainment['verdict'] };
  /** Points added after streams declared their scope complete (scopeChange). */
  grownPts: number;
  /** Whether any stream ever declared complete — without it, 0 growth means nothing. */
  everDeclared: boolean;
  chronic: number;
  blocked: { items: number; long: number };
  /** Why this release needs a look; empty when nothing stands out. */
  attention: Attention[];
}

export function releaseDigest(release: Plan, team: Roster | undefined, items: WorkItem[], today: string = todayISO()): ReleaseDigest {
  const muted = new Set(release.workStreams.filter((ws) => ws.muted).map((ws) => ws.id));
  const counted = items.filter((i) => i.workStreamId === null || !muted.has(i.workStreamId));
  const health = streamHealth(counted);

  const assessment = assessStreams(release, team, items, { today });
  const streams = sortStreams(release.workStreams.filter((ws) => !ws.muted)).map((ws) => ({
    id: ws.id,
    name: ws.name,
    verdict: assessment.byId.get(ws.id)!.forecast.verdict,
  }));
  const historic = historicContention(release, assessRelease(release, team, items));

  // Commitment: only ended sprints have a final word, and only observed ones have one
  // at all. The mean is weighted by points committed, so a tiny sprint can't swing it.
  const reviews = release.sprints
    .filter((sp) => sp.endISO < today)
    .map((sp) => ({ sp, r: sprintReview(release, sp, today) }))
    .filter((x) => x.r !== null && x.r.pts.committed > 0);
  const last = reviews.at(-1);
  const committed = reviews.reduce((a, x) => a + x.r!.pts.committed, 0);
  const kept = reviews.reduce((a, x) => a + x.r!.pts.committedCompleted, 0);

  const velocity = velocityAttainment(release, team, items, today);
  const change = scopeChange(release);
  const chronic = carryOver(release, items, today).filter((c) => c.chronic).length;
  const blockedItems = counted.filter((i) => i.status === 'Blocked');
  const longBlocked = blockedItems.filter((i) => blockedAge(i, today)?.long).length;
  const atRisk = streams.filter((s) => s.verdict === 'at-risk').length;
  const missedTarget = release.workStreams.filter((ws) => !ws.muted && assessment.byId.get(ws.id)!.forecast.missedTarget).length;
  const active = release.sprints.find((sp) => sp.startISO <= today && today <= sp.endISO) ?? null;
  const endISO = release.sprints.at(-1)?.endISO ?? null;

  const attention: Attention[] = [];
  if (atRisk > 0) attention.push('at-risk');
  if (missedTarget > 0) attention.push('missed-target');
  if (assessment.contention.overAllocated) attention.push('overbooked');
  if (velocity.verdict === 'under') attention.push('velocity-under');
  if (chronic > 0) attention.push('chronic-carry-over');
  if (longBlocked > 0) attention.push('long-blocked');
  if (change.grownPts > 0) attention.push('grew');

  return {
    releaseId: release.id,
    name: release.name,
    teamId: release.id,
    teamName: team ? team.name : null,
    startISO: planStartISO(release),
    endISO,
    freezeISO: effectiveCodeFreeze(release),
    activeSprint: active ? active.name : null,
    finished: endISO !== null && endISO < today,
    totalPts: health.totalPts,
    donePts: health.donePts,
    completionPct: health.pct,
    streams,
    atRisk,
    overbookedNow: assessment.contention.overAllocated,
    overbooked: { sprints: historic.overbookedSprints, judged: historic.judgedSprints, recorded: historic.recordedSprints },
    commitment: {
      lastPct: last ? last.r!.commitmentMetPct : null,
      lastSprint: last ? last.sp.name : null,
      meanPct: committed > 0 ? Math.round((kept / committed) * 100) : null,
      observed: reviews.length,
    },
    velocity: { pct: velocity.attainmentPct, verdict: velocity.verdict },
    grownPts: change.grownPts,
    everDeclared: change.everDeclared,
    chronic,
    blocked: { items: blockedItems.length, long: longBlocked },
    attention,
  };
}

export interface PortfolioTeam {
  teamId: string;
  teamName: string | null;
  /** Live releases first (soonest-ending first), finished ones after. */
  releases: ReleaseDigest[];
}

/**
 * Every release, digested and grouped by team, in the store's team order (releases
 * whose team is gone are grouped last under a null name). `teamId` narrows it to one
 * team, which is what a team-scoped share carries.
 */
export function portfolio(state: AppState, today: string = todayISO(), teamId: string | null = null): PortfolioTeam[] {
  // Every team with a plan to show; a bare roster has nothing to digest.
  const digests = state.teams
    .filter(hasPlan)
    // With the build catalog, as every plan screen resolves it: without it a stream
    // aiming at a build would fall to the plan-wide freeze here and nowhere else.
    .map((t) => planOf(t, today, state.builds))
    .filter((r) => teamId === null || r.id === teamId)
    .map((r) => releaseDigest(r, state.teams.find((t) => t.id === r.id), state.items.filter((i) => i.teamId === r.id), today));

  const order = new Map(state.teams.map((t, k) => [t.id, k]));
  const groups = new Map<string, PortfolioTeam>();
  for (const d of digests) {
    const g = groups.get(d.teamId) ?? { teamId: d.teamId, teamName: d.teamName, releases: [] };
    g.releases.push(d);
    groups.set(d.teamId, g);
  }
  const byEnd = (a: ReleaseDigest, b: ReleaseDigest) =>
    Number(a.finished) - Number(b.finished) || (a.endISO ?? '').localeCompare(b.endISO ?? '');
  return [...groups.values()]
    .map((g) => ({ ...g, releases: g.releases.sort(byEnd) }))
    .sort((a, b) => (order.get(a.teamId) ?? Infinity) - (order.get(b.teamId) ?? Infinity));
}

/** Reader-facing names for each attention reason — one place, shared by the screen
 *  and the summary viewer so the two can't word the same flag differently. */
export const ATTENTION_LABEL: Record<Attention, string> = {
  'at-risk': 'Streams at risk',
  'missed-target': 'Missed target build',
  overbooked: 'Team overbooked',
  'velocity-under': 'Velocity under plan',
  'chronic-carry-over': 'Chronic carry-over',
  'long-blocked': 'Blocked a week+',
  grew: 'Scope grew',
};
