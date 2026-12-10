// The v33 → v34 move, finished: each team continues from ONE of its releases.
//
// Through schema v33 a team could have several releases, each owning its own copy of
// the calendar and the streams. Merging them was ruled out (docs/team-timeline.md
// "Migration"): two copies of the same stream disagree in ways no rule settles well,
// and the user would rather pick. So the migration parks the old store under
// `AppState.awaitingSeed` (migrate.ts), this module says what there is to choose
// between, and `migrateToTeams` applies a choice.
//
// What moves with the chosen release is everything the app observed and the user
// entered, because none of it can be fetched again: the sprint readings, planned
// velocity, days off, every stream's enrichment, blocked-since dates and edits not
// yet pushed. The releases not chosen are left behind. Their history stays in the
// raw v33 copy storage.ts keeps, and any of their streams still open come back,
// without history, on the team's next sync.
//
// Pure: no storage, no clock, no ids drawn at random — the same input and choice
// always produce the same state, which is what lets the seed run every demo release
// through here.

import { SPRINT_LEN_DAYS, type AppState, type AwaitingSeed, type Build, type Release, type Roster, type Team, type WorkItem } from '../types';
import { stampPlanFreeze } from '../lib/buildDeadline';

/** The releases one team can continue from. `team` is null for a release whose team
 *  is unknown (a connector release imported or never synced): it becomes a team of
 *  its own, so it has exactly one candidate. */
export interface SeedCandidates {
  /** Stable key for this group: the team id, or `release:<id>` for a teamless one. */
  key: string;
  team: Roster | null;
  /** Most recent first, so the default choice is the head. */
  releases: Release[];
}

/** For each group key, the id of the release it continues from (absent: a team with
 *  no releases, which keeps its roster and starts with an empty plan). */
export type SeedChoice = Record<string, string>;

const teamlessKey = (r: Release) => `release:${r.id}`;

/** A release's team id, or null when it points at no team that exists. */
const teamOf = (seed: AwaitingSeed, r: Release): string | null =>
  r.teamId && seed.teams.some((t) => t.id === r.teamId) ? r.teamId : null;

/** What there is to choose between, team by team, in the roster's order and then
 *  the teamless releases in theirs. */
export function seedCandidates(seed: AwaitingSeed): SeedCandidates[] {
  // Newest first by start date; a tie (two releases started the same day) falls back
  // to the later one in the store, which is the one created more recently.
  const byRecency = (rs: Release[]) =>
    rs
      .map((r, i) => ({ r, i }))
      .sort((a, b) => b.r.startISO.localeCompare(a.r.startISO) || b.i - a.i)
      .map(({ r }) => r);

  const groups: SeedCandidates[] = seed.teams.map((team) => ({
    key: team.id,
    team,
    releases: byRecency(seed.releases.filter((r) => teamOf(seed, r) === team.id)),
  }));
  for (const r of seed.releases) {
    if (teamOf(seed, r) === null) groups.push({ key: teamlessKey(r), team: null, releases: [r] });
  }
  return groups;
}

/** The most recent release for every group that has one. */
export function defaultSeedChoice(seed: AwaitingSeed): SeedChoice {
  const choice: SeedChoice = {};
  for (const g of seedCandidates(seed)) if (g.releases[0]) choice[g.key] = g.releases[0].id;
  return choice;
}

/** Whether anyone has a real choice to make: some team has more than one release.
 *  When not, the default is the only choice and the screen is skipped. */
export const needsSeedChoice = (seed: AwaitingSeed): boolean =>
  seedCandidates(seed).some((g) => g.releases.length > 1);

/** The result of applying a choice: the team-owned slices, and where each retired
 *  release id now leads. */
export interface TeamMigration {
  teams: Team[];
  items: WorkItem[];
  /** Every release id, chosen or not, mapped to the team it belonged to. */
  redirects: Record<string, string>;
  /** Each chosen release id mapped to the team that continues from it — the ids
   *  whose per-release preferences move to the team. */
  seeded: Record<string, string>;
}

/** An empty plan, for a team with no release to continue from. */
const emptyPlan = (roster: Roster): Team => ({
  ...roster,
  workStreams: [],
  events: [],
  sprints: [],
  connector: null,
  sync: null,
  autoSyncMinutes: null,
  sprintLengthDays: SPRINT_LEN_DAYS,
  catalog: null,
});

/** The team that continues from `r`: its roster, with the release's plan fields. */
const teamFrom = (roster: Roster, r: Release, builds: readonly Build[]): Team => ({
  ...roster,
  // A team has no plan-wide freeze (schema v36): the release's moves onto the
  // streams that planned against it, so no deadline moves on the day of upgrade.
  workStreams: stampPlanFreeze(r.workStreams, r.codeFreezeISO, builds),
  events: r.events,
  sprints: r.sprints,
  connector: r.connector,
  sync: r.sync,
  autoSyncMinutes: r.autoSyncMinutes ?? null,
  sprintLengthDays: r.sprintLengthDays,
  catalog: r.catalog ?? null,
  ...(r.pendingMemberOverrides?.length ? { pendingMemberOverrides: r.pendingMemberOverrides } : {}),
});

/**
 * Apply a seed choice. A group with no entry in `choice` falls back to its default
 * (the most recent release), so a partial choice is never a lost team.
 *
 * A teamless release becomes a team named after it, with an empty roster that its
 * first sync fills in; its id is derived from the release's (`team_<release id>`),
 * so links and tests can find it.
 */
export function migrateToTeams(seed: AwaitingSeed, choice: SeedChoice = {}, builds: readonly Build[] = []): TeamMigration {
  const teams: Team[] = [];
  const redirects: Record<string, string> = {};
  const seeded: Record<string, string> = {};
  const chosenTeam = new Map<string, string>(); // release id -> team id, chosen only

  for (const g of seedCandidates(seed)) {
    const roster: Roster = g.team ?? {
      id: `team_${g.releases[0].id}`,
      name: g.releases[0].name,
      velocity: 0,
      members: [],
      externalId: null,
    };
    for (const r of g.releases) redirects[r.id] = roster.id;
    const pick =
      g.releases.find((r) => r.id === choice[g.key]) ?? g.releases[0];
    if (!pick) {
      teams.push(emptyPlan(roster));
      continue;
    }
    teams.push(teamFrom(roster, pick, builds));
    chosenTeam.set(pick.id, roster.id);
    seeded[pick.id] = roster.id;
  }

  // Only the chosen release's items move. Their stream and sprint ids are the
  // release's own, which the team now owns verbatim, so no reference needs mapping.
  const items: WorkItem[] = [];
  for (const legacyItem of seed.items) {
    const teamId = chosenTeam.get(legacyItem.releaseId);
    if (!teamId) continue;
    const { releaseId: _releaseId, ...rest } = legacyItem;
    items.push({ ...rest, teamId });
  }

  return { teams, items, redirects, seeded };
}

/**
 * Finish a parked v34 store: apply `choice` to its `awaitingSeed`, merge the
 * redirects into `meta`, and clear the parked data. Returns the state unchanged
 * when nothing is parked. Pure; the caller moves per-release preferences (see
 * {@link TeamMigration.seeded}), which live outside the domain blob.
 */
export function finishSeedChoice(state: AppState, choice: SeedChoice): { state: AppState; seeded: Record<string, string> } {
  if (!state.awaitingSeed) return { state, seeded: {} };
  const moved = migrateToTeams(state.awaitingSeed, choice, state.builds);
  return {
    state: {
      ...state,
      teams: [...state.teams, ...moved.teams],
      items: [...state.items, ...moved.items],
      meta: { ...state.meta, releaseRedirects: { ...state.meta.releaseRedirects, ...moved.redirects } },
      awaitingSeed: null,
    },
    seeded: moved.seeded,
  };
}
