// Lookups over an AppState snapshot. Pure, so the same function works inside a
// `useStore(...)` selector (reactive) and against a plain snapshot (tests, async
// flows) alike — there is no separate "read the store outside React" path.

import type { AppState, Release, Team, WorkItem } from '../types';
import { hasPlan, planOf } from '../lib/plan';

/** The team with this id, or undefined. */
export const selTeam = (s: AppState, id: string | undefined): Team | undefined =>
  s.teams.find((t) => t.id === id);

export { planOf };

// Memoised per team object: the store replaces a team only when it changes, so the
// view keeps a stable identity across renders, and a `useStore(selRelease)` doesn't
// see a new object (and re-render) on every unrelated store update.
const plans = new WeakMap<Team, Release>();

/** The plan of the team with this id, as a release view; undefined when there is
 *  no such team. */
export const selRelease = (s: AppState, id: string | undefined): Release | undefined => {
  const team = selTeam(s, id);
  if (!team) return undefined;
  let plan = plans.get(team);
  if (!plan) {
    plan = planOf(team);
    plans.set(team, plan);
  }
  return plan;
};

/** Every team that has a plan to show (see lib/plan `hasPlan`), as release views, in
 *  team order. */
export const selReleases = (s: AppState): Release[] =>
  s.teams.filter(hasPlan).map((t) => selRelease(s, t.id)!);

/** Every work item on a team's plan. */
export const selItemsFor = (s: AppState, teamId: string): WorkItem[] =>
  s.items.filter((i) => i.teamId === teamId);

/** Every work item assigned to one of a team's work streams. */
export const selItemsForStream = (s: AppState, teamId: string, wsId: string): WorkItem[] =>
  s.items.filter((i) => i.teamId === teamId && i.workStreamId === wsId);

/** Unassigned = on this plan's own build (build === null, i.e. not carried in from
 *  a prior build) but not yet organized into a work stream. Carried-in items
 *  without a stream are NOT unassigned — they surface via the backlog. */
export const selUnassignedItems = (s: AppState, teamId: string): WorkItem[] =>
  s.items.filter((i) => i.teamId === teamId && i.workStreamId === null && i.build === null);

/** Backlog = every incomplete item on the plan (the team's remaining work),
 *  regardless of build or work-stream assignment. */
export const selBacklogItems = (s: AppState, teamId: string): WorkItem[] =>
  s.items.filter((i) => i.teamId === teamId && i.status !== 'Complete');

/** The work item with this id, or undefined. */
export const selItem = (s: AppState, id: string): WorkItem | undefined =>
  s.items.find((i) => i.id === id);

/** Count of items in a team's push queue: dirty synced items (edits) plus
 *  locally-queued creates (`pendingCreate`). Drives the Push button's count/visibility. */
export const selDirtyCount = (s: AppState, teamId: string): number =>
  s.items.filter(
    (i) => i.teamId === teamId && ((i.externalId !== null && i.dirtyFields.length > 0) || i.pendingCreate),
  ).length;
