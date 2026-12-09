// A team's plan, presented as a Release.
//
// Since schema v34 there is no stored release: the team owns its calendar and its
// streams (types.ts `Team`, docs/team-timeline.md). Everything written against a
// release — the derivations, the view hooks, the snapshot, the export — reads this
// view instead, until the screens move to the team model in Phase 3 and the view is
// renamed. The id is the team's, so a route, a facet key and an item's `teamId` all
// name the same thing.
//
// Pure, like the rest of lib/: the store's selectors memoise on top of it.

import type { AppState, Build, Release, Team } from '../types';
import { buildDeadlines } from './buildDeadline';
import { todayISO } from './dates';

/** The plan of `team`, as a release view, with each stream's build deadline
 *  resolved against the catalog as of `today` (lib/buildDeadline.ts). `startISO` is
 *  where the calendar begins; a team with no sprints yet has no calendar and reads
 *  as starting `today`, so the question never goes blank. */
export function planOf(team: Team, today: string = todayISO(), builds: readonly Build[] = []): Release {
  const deadlines = buildDeadlines(team.workStreams, builds, today);
  return {
    ...(Object.keys(deadlines).length ? { buildDeadlines: deadlines } : {}),
    id: team.id,
    name: team.name,
    startISO: team.sprints[0]?.startISO ?? today,
    teamId: team.id,
    workStreams: team.workStreams,
    events: team.events,
    sprints: team.sprints,
    codeFreezeISO: team.codeFreezeISO,
    externalId: null,
    connector: team.connector,
    sync: team.sync,
    autoSyncMinutes: team.autoSyncMinutes,
    sprintLengthDays: team.sprintLengthDays,
    catalog: team.catalog,
    pendingMemberOverrides: team.pendingMemberOverrides,
  };
}

/** Whether a team has a plan to show: a calendar, or a connector that will supply
 *  one. A bare roster (made on the Teams screen and never connected) has neither. */
export const hasPlan = (team: Team): boolean => team.sprints.length > 0 || team.connector !== null;

/** The plan of the team with this id, or undefined. */
export function planById(state: AppState, teamId: string, today: string = todayISO()): Release | undefined {
  const team = state.teams.find((t) => t.id === teamId);
  return team && planOf(team, today, state.builds);
}
