// What a team plan SHOWS, as distinct from what it computes over.
//
// A team's calendar keeps going, so a plan screen drawing every sprint would grow
// without end. It shows a window instead (docs/team-timeline.md, "What the team
// screen shows"): the last few ended sprints, the current one, and everything
// ahead. Older sprints fold into History. Likewise a stream finished long ago folds
// away rather than sitting on the plan forever.
//
// Presentation only. Every derivation — forecasts, runway, readings, burndown,
// contention — still reads the whole calendar and every stream; nothing here feeds
// them. Pure and clock-free: `today` is a parameter.

import type { Plan, Sprint, WorkItem, WorkStream } from '../types';
import { effectiveCodeFreeze, effectiveStreamCodeFreeze } from './derive';

/**
 * Index of the first sprint in view: `keepEnded` sprints before the current one
 * (the first that hasn't ended — the active sprint, or the next one between
 * sprints). With every sprint ended, the last `keepEnded` stay in view. Sprints
 * before the index fold into History; 0 means nothing folds.
 */
export function windowStartIndex(sprints: readonly Sprint[], today: string, keepEnded: number): number {
  const current = sprints.findIndex((sp) => sp.endISO >= today);
  const firstOpen = current < 0 ? sprints.length : current;
  return Math.max(0, firstOpen - Math.max(0, keepEnded));
}

/**
 * Split streams into the ones the plan shows and the finished ones it folds away.
 *
 * A stream folds only when it is COMPLETE — it has items and every one is done —
 * AND its work ended before the window: the latest sprint holding any of its items
 * ended before `windowStartISO`. So a stream doesn't vanish the day it finishes;
 * it leaves once its last sprint scrolls into History. A stream with no items is
 * never complete (nothing was done, not everything), and `planningState: 'complete'`
 * is beside the point here: it says the scope is settled, not that the work is.
 * A finished stream whose items carry no sprint has nothing to date it by, so it
 * folds. `windowStartISO` null (nothing folded) keeps every stream.
 */
export function partitionStreams<W extends Pick<WorkStream, 'id'>>(
  streams: readonly W[],
  items: readonly Pick<WorkItem, 'workStreamId' | 'sprintId' | 'status'>[],
  sprints: readonly Sprint[],
  windowStartISO: string | null,
): { shown: W[]; completed: W[] } {
  if (windowStartISO === null) return { shown: [...streams], completed: [] };
  const endOf = new Map(sprints.map((sp) => [sp.id, sp.endISO] as const));
  const shown: W[] = [];
  const completed: W[] = [];
  for (const ws of streams) {
    const its = items.filter((i) => i.workStreamId === ws.id);
    const done = its.length > 0 && its.every((i) => i.status === 'Complete');
    const lastEnd = its.reduce<string | null>((max, i) => {
      const end = i.sprintId ? endOf.get(i.sprintId) ?? null : null;
      return end !== null && (max === null || end > max) ? end : max;
    }, null);
    (done && (lastEnd === null || lastEnd < windowStartISO) ? completed : shown).push(ws);
  }
  return { shown, completed };
}

// ── What a summary covers ───────────────────────────────────────────────────
// The plan screen's window is a viewing preference: the last N ended sprints. A
// summary is read by someone who can't change that setting, so its span comes from
// the work instead — the work in flight (docs/team-timeline.md, Phase 5): from the
// first sprint holding work of any open stream through the latest deadline among
// them. Every open stream's whole burn line is in it, and a retrospective over it
// answers what the old whole-release view did: how is the work we're doing going.
//
// What makes a stream count is having open work: it isn't muted (not this team's
// work), it has items, and one of them isn't done. A stream with no items has
// nothing to date it by, and the Unassigned bucket isn't a stream.

/** A run of a plan's sprints, inclusive at both ends, and the streams it covers. */
export interface PlanSpan {
  /** 'work': the work in flight. 'window': the plan screen's window, used when the
   *  work-in-flight span would not fit (or there is no work in flight). */
  kind: 'work' | 'window';
  startIndex: number;
  endIndex: number;
  /** Ids of the streams the span covers. */
  streamIds: string[];
}

/** Index of the sprint a date falls in or, between sprints, the one before it;
 *  -1 before the first. */
const sprintIndexAt = (sprints: readonly Sprint[], iso: string): number => {
  let k = -1;
  sprints.forEach((sp, i) => {
    if (sp.startISO <= iso) k = i;
  });
  return k;
};

/**
 * The work in flight, or null when no stream has open work. Always includes the
 * current sprint, so a summary says where the team is even when every open stream
 * starts later. Streams covered: the open ones, the ones with no items (they show
 * on the plan, reserving capacity against nothing), and finished ones whose last
 * sprint falls inside the span — what was delivered alongside what's in flight.
 */
export function workInFlightSpan(plan: Plan, items: readonly WorkItem[], today: string): PlanSpan | null {
  const { sprints } = plan;
  if (sprints.length === 0) return null;
  const indexOf = new Map(sprints.map((sp, i) => [sp.id, i] as const));
  // The first sprint that hasn't ended; with every sprint over, the last one.
  const firstOpen = sprints.findIndex((sp) => sp.endISO >= today);
  const current = firstOpen < 0 ? sprints.length - 1 : firstOpen;

  const streams = plan.workStreams.filter((ws) => !ws.muted);
  const itemsOf = (wsId: string) => items.filter((i) => i.workStreamId === wsId);
  const sprintIdxs = (its: readonly WorkItem[]) =>
    its.flatMap((i) => (i.sprintId != null && indexOf.has(i.sprintId) ? [indexOf.get(i.sprintId)!] : []));

  const open = streams.filter((ws) => itemsOf(ws.id).some((i) => i.status !== 'Complete'));
  if (open.length === 0) return null;

  let start = current;
  let end = current;
  for (const ws of open) {
    const at = sprintIdxs(itemsOf(ws.id));
    if (at.length) {
      start = Math.min(start, ...at);
      end = Math.max(end, ...at);
    }
    // Through its deadline, even where nothing is scheduled yet: the capacity it is
    // forecast against runs there.
    end = Math.max(end, sprintIndexAt(sprints, effectiveStreamCodeFreeze(plan, ws)));
  }

  const streamIds = streams
    .filter((ws) => {
      const its = itemsOf(ws.id);
      if (its.length === 0 || open.includes(ws)) return true;
      const at = sprintIdxs(its);
      return at.length > 0 && Math.max(...at) >= start;
    })
    .map((ws) => ws.id);
  return { kind: 'work', startIndex: start, endIndex: end, streamIds };
}

/** The plan screen's window as a span: the same sprints and streams it shows. */
export function windowSpan(plan: Plan, items: readonly WorkItem[], today: string, keepEnded: number): PlanSpan {
  const startIndex = windowStartIndex(plan.sprints, today, keepEnded);
  const startISO = startIndex > 0 ? plan.sprints[startIndex]?.startISO ?? null : null;
  const { shown } = partitionStreams(plan.workStreams.filter((ws) => !ws.muted), items, plan.sprints, startISO);
  return { kind: 'window', startIndex, endIndex: Math.max(0, plan.sprints.length - 1), streamIds: shown.map((ws) => ws.id) };
}

/** The plan cut to a span's sprints. The plan-wide freeze is pinned to the full
 *  plan's, because its fallback is the last sprint's end — cutting the calendar
 *  would otherwise move every deadline that rests on it. */
export function slicePlan(plan: Plan, span: Pick<PlanSpan, 'startIndex' | 'endIndex'>): Plan {
  return {
    ...plan,
    codeFreezeISO: effectiveCodeFreeze(plan),
    sprints: plan.sprints.slice(span.startIndex, span.endIndex + 1),
  };
}
