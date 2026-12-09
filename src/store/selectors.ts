// Lookups over an AppState snapshot. Pure, so the same function works inside a
// `useStore(...)` selector (reactive) and against a plain snapshot (tests, async
// flows) alike — there is no separate "read the store outside React" path.

import type { AppState, Build, Release, Team, WorkItem } from '../types';
import { hasPlan, planOf } from '../lib/plan';
import { todayISO } from '../lib/dates';

/** The team with this id, or undefined. */
export const selTeam = (s: AppState, id: string | undefined): Team | undefined =>
  s.teams.find((t) => t.id === id);

export { planOf };

// Memoised per team object: the store replaces a team only when it changes, so the
// view keeps a stable identity across renders, and a `useStore(selRelease)` doesn't
// see a new object (and re-render) on every unrelated store update. The view also
// depends on the build catalog (stream deadlines) and on the date (a build freezing
// overnight moves a missed stream to the next build), so either changing rebuilds it.
const plans = new WeakMap<Team, { builds: readonly Build[]; today: string; plan: Release }>();

/** The plan of the team with this id, as a release view; undefined when there is
 *  no such team. */
export const selRelease = (s: AppState, id: string | undefined): Release | undefined => {
  const team = selTeam(s, id);
  if (!team) return undefined;
  const today = todayISO();
  const hit = plans.get(team);
  if (hit && hit.builds === s.builds && hit.today === today) return hit.plan;
  const plan = planOf(team, today, s.builds);
  plans.set(team, { builds: s.builds, today, plan });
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

/** Unassigned = on the team's plan but not yet organized into a work stream. (Before
 *  team sync it also required the plan's own build, to leave out items carried in
 *  from a prior release; a team's plan doesn't end, so nothing is carried.) */
export const selUnassignedItems = (s: AppState, teamId: string): WorkItem[] =>
  s.items.filter((i) => i.teamId === teamId && i.workStreamId === null);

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
