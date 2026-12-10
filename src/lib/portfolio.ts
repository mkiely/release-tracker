// The portfolio: every team's plan on one screen, for the person reporting up
// across several teams. One row per team — each team runs one continuing plan.
//
// A digest is deliberately built from the same functions each plan's own screens
// use — assessStreams for the verdicts, assessRelease + historicContention for "N of
// M sprints overbooked", the sprint reviews, velocity attainment, scope change,
// carry-over and blocked age. Nothing here computes a figure of its own, so the
// portfolio can never disagree with the plan it summarises; it only chooses which
// figures sit side by side.
//
// Pure, like derive.ts: `today` is a parameter.

import type { AppState, Plan, Roster, WorkItem } from '../types';
import type { HealthVerdict, VelocityAttainment } from './derive';
import { blockedAge, streamHealth, upcomingFreezes, velocityAttainment } from './derive';
import { assessRelease, assessStreams } from './streamAssessment';
import { carryOver, historicContention, scopeChange, sprintReview } from './sprintHistory';
import { sortStreams } from './streamOrder';
import { todayISO } from './dates';
import { hasPlan, planOf } from './plan';

/** A reason a plan needs a look, in the order a reader would raise them. */
export type Attention = 'at-risk' | 'missed-target' | 'overbooked' | 'velocity-under' | 'chronic-carry-over' | 'long-blocked' | 'grew';

export interface PlanDigest {
  teamId: string;
  /** The team's name. */
  name: string;
  /** The last sprint's end; null for a plan with no sprints. */
  endISO: string | null;
  /** The next freeze ahead among streams with work left (derive.upcomingFreezes);
   *  null when none is dated ahead. Links made before schema v36 carry the plan-wide
   *  freeze here, which is the closest thing they had. */
  freezeISO: string | null;
  /** The build that freeze belongs to; null for a stream's own override. Optional:
   *  links made before it existed omit it, and the payload version didn't move. */
  freezeBuild?: string | null;
  /** The sprint underway, by name. */
  activeSprint: string | null;
  /** Every sprint on the calendar has ended — a team with nothing scheduled ahead.
   *  Listed after the live ones. */
  finished: boolean;
  /** Muted streams out, the no-stream bucket in — as the plan's own headline. */
  totalPts: number;
  donePts: number;
  completionPct: number;
  /** Every counted stream with its forecast verdict, in the plan's stream order. */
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
  /** Points added after streams settled their scope (scopeChange). */
  grownPts: number;
  /** Whether any stream ever declared complete — without it, 0 growth means nothing. */
  everDeclared: boolean;
  chronic: number;
  blocked: { items: number; long: number };
  /** Why this plan needs a look; empty when nothing stands out. */
  attention: Attention[];
}

export function planDigest(release: Plan, team: Roster | undefined, items: WorkItem[], today: string = todayISO()): PlanDigest {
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

  const nextFreeze = upcomingFreezes(release, (wsId) => assessment.byId.get(wsId)!.health.openCount > 0, today)[0];

  const attention: Attention[] = [];
  if (atRisk > 0) attention.push('at-risk');
  if (missedTarget > 0) attention.push('missed-target');
  if (assessment.contention.overAllocated) attention.push('overbooked');
  if (velocity.verdict === 'under') attention.push('velocity-under');
  if (chronic > 0) attention.push('chronic-carry-over');
  if (longBlocked > 0) attention.push('long-blocked');
  if (change.grownPts > 0) attention.push('grew');

  return {
    teamId: release.id,
    name: release.name,
    endISO,
    freezeISO: nextFreeze?.dateISO ?? null,
    freezeBuild: nextFreeze?.build ?? null,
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

/**
 * Every team's plan, digested, one per team: live plans in the store's team order,
 * then those with nothing scheduled ahead. `teamId` narrows it to one team, which is
 * what a team-scoped share carries.
 */
export function portfolio(state: AppState, today: string = todayISO(), teamId: string | null = null): PlanDigest[] {
  // Every team with a plan to show; a bare roster has nothing to digest.
  return state.teams
    .filter(hasPlan)
    .filter((t) => teamId === null || t.id === teamId)
    // With the build catalog, as every plan screen resolves it: without it a stream
    // aiming at a build would fall to the plan-wide freeze here and nowhere else.
    .map((t) => planDigest(planOf(t, today, state.builds), t, state.items.filter((i) => i.teamId === t.id), today))
    // Stable: ties keep the store's team order.
    .sort((a, b) => Number(a.finished) - Number(b.finished));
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
