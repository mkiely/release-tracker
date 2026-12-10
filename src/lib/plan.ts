// A team's plan: the team itself plus what depends on the org's build catalog and
// today's date, resolved once so the derivations stay one-argument.
//
// Since schema v34 the team owns its calendar and its streams (types.ts `Team`,
// docs/team-timeline.md); `Plan` is that team with each stream's build deadline
// worked out (lib/buildDeadline.ts). The plan's id IS the team's, so a route, a
// facet key and an item's `teamId` all name the same thing.
//
// Pure, like the rest of lib/: the store's selectors memoise on top of it.

import type { AppState, Build, Plan, Release, Roster, Sprint, Team } from '../types';
import { buildDeadlines } from './buildDeadline';
import { todayISO } from './dates';

/** The plan of `team`, with each stream's build deadline resolved against the
 *  catalog as of `today`. */
export function planOf(team: Team, today: string = todayISO(), builds: readonly Build[] = []): Plan {
  const deadlines = buildDeadlines(team.workStreams, builds, today);
  return Object.keys(deadlines).length ? { ...team, buildDeadlines: deadlines } : team;
}

/** Whether a team has a plan to show: a calendar, or a connector that will supply
 *  one. A bare roster (made on the Teams screen and never connected) has neither. */
export const hasPlan = (team: Team): boolean => team.sprints.length > 0 || team.connector !== null;

/** The plan of the team with this id, or undefined. */
export function planById(state: AppState, teamId: string, today: string = todayISO()): Plan | undefined {
  const team = state.teams.find((t) => t.id === teamId);
  return team && planOf(team, today, state.builds);
}

/** Where a plan's calendar begins: its first sprint's start, or `fallback` (today)
 *  for a team whose connector hasn't supplied a calendar yet. */
export const planStartISO = (plan: { sprints: readonly Sprint[] }, fallback: string = todayISO()): string =>
  plan.sprints[0]?.startISO ?? fallback;

/** A v33 release read as a plan, for the code that still meets one: the migration,
 *  stamping readings before the move. Its plan-wide freeze is left behind: readings
 *  don't read deadlines, and the move stamps it onto the streams. The team fields come from the release's roster, or stand empty. */
export function planOfRelease(release: Release, roster?: Roster): Plan {
  return {
    id: release.id,
    name: roster?.name ?? release.name,
    velocity: roster?.velocity ?? 0,
    members: roster?.members ?? [],
    externalId: roster?.externalId ?? null,
    workStreams: release.workStreams,
    events: release.events,
    sprints: release.sprints,
    connector: release.connector,
    sync: release.sync,
    autoSyncMinutes: release.autoSyncMinutes,
    sprintLengthDays: release.sprintLengthDays,
    catalog: release.catalog,
    pendingMemberOverrides: release.pendingMemberOverrides,
  };
}
