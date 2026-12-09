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

import type { Sprint, WorkItem, WorkStream } from '../types';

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
