// Entity factories for tests.
//
// Ten test files each used to define their own item()/release()/team() literal.
// That made adding a field to a domain type a ten-file edit, and it had already
// been paid for once (see docs/REARCHITECTURE.md, where itemType and
// nonContributing broke several fixtures at once when they were introduced).
// One of those literals ended in `as WorkItem`, silently papering over the fields
// it was missing.
//
// Every factory here returns a COMPLETE, valid entity — no casts — and takes a
// Partial override. A new required field is added in exactly one place.
//
// These are deliberately bland: a test that cares about a value states it in its
// own overrides, so the assertion and the value that drives it stay next to each
// other. Test files are still expected to wrap these with their own domain-shaped
// helpers (`aTeamOf(5, 40)`, a particular release under test); the point is that
// the wrapper supplies meaning, not the twenty fields underneath it.

import type {
  AppState,
  LegacyWorkItem,
  Member,
  Plan,
  Release,
  ReleaseCatalog,
  Roster,
  ReleaseConnector,
  ReleaseEvent,
  Sprint,
  Status,
  Team,
  WorkItem,
  WorkStream,
} from '../types';
import { SCHEMA_VERSION } from '../types';
import { stampPlanFreeze } from '../lib/buildDeadline';

/** Monotonic suffix for factories that must not collide within a test. */
let seq = 0;
const nextId = (prefix: string): string => `${prefix}_${++seq}`;

export function aMember(over: Partial<Member> = {}): Member {
  return {
    id: nextId('m'),
    name: 'Member',
    externalId: null,
    nonContributing: false,
    ...over,
  };
}

/** A roster: the team's people and velocity, with no plan. What the derivations
 *  take, and the shape a pre-v34 team had. */
export function aRoster(over: Partial<Roster> = {}): Roster {
  return {
    id: 'team_1',
    name: 'Team',
    velocity: 40,
    externalId: null,
    members: [aMember({ id: 'm1', name: 'Ada' }), aMember({ id: 'm2', name: 'Marco' })],
    ...over,
  };
}

/** A team with the plan of {@link aRelease}: two sprints and one work stream, no
 *  connector. Its plan view (`planOf`) is that release with the team's id. */
export function aTeam(over: Partial<Team> = {}): Team {
  const r = aRelease();
  return {
    ...aRoster(),
    workStreams: r.workStreams,
    events: r.events,
    sprints: r.sprints,
    connector: null,
    sync: null,
    sprintLengthDays: 14,
    catalog: null,
    ...over,
  };
}

/** The same team bound to a connector — the shape sync, push and share tests need. */
export function aConnectorTeam(over: Partial<Team> = {}): Team {
  return aTeam({ connector: { type: 'acme', config: {} }, ...over });
}

/** A team of `contributing` capacity-bearing members plus, optionally, some who
 *  don't count toward capacity (EMs, PMs). The shape most capacity maths needs. */
export function aTeamOf(contributing: number, velocity: number, nonContributing = 0): Roster {
  return aRoster({
    velocity,
    members: [
      ...Array.from({ length: contributing }, (_, i) => aMember({ id: `c${i}`, name: `C${i}` })),
      ...Array.from({ length: nonContributing }, (_, i) =>
        aMember({ id: `nc${i}`, name: `NC${i}`, nonContributing: true }),
      ),
    ],
  });
}

export function aStream(over: Partial<WorkStream> = {}): WorkStream {
  return {
    id: 'ws1',
    name: 'API',
    externalId: null,
    engineersRequired: null,
    planningState: 'open',
    muted: false,
    targetBuild: null,
    externalUrl: null,
    attributes: {},
    ...over,
  };
}

/** Default span is Mon 13 Apr – Sun 26 Apr 2026: a standard 14-day sprint with
 *  exactly 10 business days, which most capacity expectations are written against. */
export function aSprint(over: Partial<Sprint> = {}): Sprint {
  return {
    id: 'sp1',
    name: 'Sprint 1',
    startISO: '2026-04-13',
    endISO: '2026-04-26',
    daysOff: 0,
    externalId: null,
    plannedVelocity: null,
    opening: null,
    closing: null,
    ...over,
  };
}

export function anEvent(over: Partial<ReleaseEvent> = {}): ReleaseEvent {
  return {
    id: nextId('ev'),
    label: 'Milestone',
    startISO: '2026-04-24',
    endISO: '2026-04-24',
    importance: 'normal',
    externalId: null,
    ...over,
  };
}

export function aCatalog(over: Partial<ReleaseCatalog> = {}): ReleaseCatalog {
  return { itemTypes: [], statuses: [], workStreamFields: [], ...over };
}

/** A plan view (no connector) with two sprints and one work stream. Its id is the
 *  team's, as `planOf` makes it. Pass an `id` for a pre-v34 release literal. */
export function aRelease(over: Partial<Release> = {}): Release {
  return {
    id: 'team_1',
    name: 'Orion 2.0',
    startISO: '2026-04-13',
    teamId: 'team_1',
    workStreams: [aStream()],
    events: [],
    sprints: [
      aSprint({ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26' }),
      aSprint({ id: 'sp2', name: 'Sprint 2', startISO: '2026-04-27', endISO: '2026-05-10' }),
    ],
    codeFreezeISO: null,
    externalId: null,
    connector: null,
    sync: null,
    catalog: null,
    sprintLengthDays: 14,
    ...over,
  };
}

/** A team's plan, as derivations and screens read it ({@link Plan}): the default
 *  roster on {@link aRelease}'s calendar. */
export function aPlan(over: Partial<Plan> = {}): Plan {
  const r = aRelease();
  return {
    ...aRoster({ id: r.id }),
    name: r.name,
    workStreams: r.workStreams,
    events: r.events,
    sprints: r.sprints,
    connector: null,
    sync: null,
    catalog: null,
    sprintLengthDays: 14,
    ...over,
  };
}

/** The same plan bound to a connector. */
export function aConnectorPlan(over: Partial<Plan> = {}): Plan {
  return aPlan({ connector: { type: 'acme', config: {} }, ...over });
}

/** The same release bound to a connector — the shape sync, push and share tests
 *  need. Pass `connector` to change which one. */
export function aConnectorRelease(over: Partial<Release> = {}): Release {
  const connector: ReleaseConnector = { type: 'acme', config: {} };
  return aRelease({ connector, externalId: 'EXT-REL-1', ...over });
}

export function anItem(over: Partial<WorkItem> = {}): WorkItem {
  return {
    id: nextId('it'),
    teamId: 'team_1',
    workStreamId: 'ws1',
    sprintId: 'sp1',
    key: 'K-1',
    subject: 'Subject',
    description: '',
    descriptionFormat: 'text',
    status: 'Not Started' as Status,
    points: 3,
    externalId: null,
    assignedMemberId: null,
    build: null,
    externalUrl: null,
    dirtyFields: [],
    syncedValues: null,
    itemType: null,
    statusNative: null,
    attributes: {},
    createdISO: null,
    createdBy: null,
    blockedSinceISO: null,
    updatedISO: null,
    ...over,
  };
}

/**
 * A synced item: has an externalId and a baseline, so the dirty/revert/push paths
 * apply to it. `syncedValues` defaults to matching the item — i.e. clean.
 *
 * Tests the absence of a baseline by passing `syncedValues: null`, which is a
 * meaningfully different state from "not specified" (a synced item that predates
 * baselines can't be reverted). Hence the `in` check rather than `??`, which
 * would silently overwrite an explicit null with a default baseline.
 */
export function aSyncedItem(over: Partial<WorkItem> = {}): WorkItem {
  const base = anItem({ externalId: 'EXT-1', key: 'EXT-1', ...over });
  if ('syncedValues' in over) return { ...base, syncedValues: over.syncedValues };
  return { ...base, syncedValues: { points: base.points, sprint: base.sprintId } };
}

/** A pre-v34 item, which belonged to a release rather than a team. For migration
 *  and seed-choice tests. */
export function aLegacyItem(over: Partial<LegacyWorkItem> = {}): LegacyWorkItem {
  const { teamId: _teamId, ...rest } = anItem();
  return { ...rest, releaseId: 'rel_1', ...over };
}

/** A team per release: the release's plan on the roster it named (or the first
 *  roster given), under the RELEASE's id, so items written against a release id
 *  still find their plan. Lets a test state a plan the way it reads — as a
 *  release — while the store holds teams. Two releases on one roster become two
 *  teams sharing that roster's people. */
export function teamsFromReleases(releases: readonly Release[], rosters: readonly Roster[] = [aRoster()]): Team[] {
  return releases.map((r) => {
    // No rosters at all states a release with no team: a nameless, empty roster.
    const roster = rosters.find((t) => t.id === r.teamId) ?? rosters[0] ?? aRoster({ name: '', velocity: 0, members: [] });
    return {
      id: r.id,
      name: roster.name,
      velocity: roster.velocity,
      externalId: roster.externalId,
      members: roster.members,
      // As seeding does: a release's plan-wide freeze lands on its streams.
      workStreams: stampPlanFreeze(r.workStreams, r.codeFreezeISO, []),
      events: r.events,
      sprints: r.sprints,
      connector: r.connector,
      sync: r.sync,
      autoSyncMinutes: r.autoSyncMinutes,
      sprintLengthDays: r.sprintLengthDays,
      catalog: r.catalog,
      ...(r.pendingMemberOverrides ? { pendingMemberOverrides: r.pendingMemberOverrides } : {}),
    };
  });
}

/** A whole store snapshot at the current schema version. Pass `releases` to state
 *  the plans as releases ({@link teamsFromReleases}); `teams` are then the rosters
 *  they name. */
export function aState(
  over: Partial<Omit<AppState, 'teams'>> & { teams?: readonly (Roster | Team)[]; releases?: readonly Release[] } = {},
): AppState {
  const { releases, teams, ...rest } = over;
  // Rosters alone (no plan of their own, no releases given) get the default plan,
  // on the first of them — what a state of one team and {@link aRelease} always was.
  const rostersOnly = teams !== undefined && teams.every((t) => !('sprints' in t));
  const plans = releases ?? (rostersOnly && teams.length ? [aRelease({ id: teams[0].id, teamId: teams[0].id })] : null);
  return {
    version: SCHEMA_VERSION,
    items: [],
    builds: [],
    meta: { lastSyncISO: null },
    ...rest,
    teams: plans
      ? teamsFromReleases(plans, teams ?? [aRoster()])
      : // A bare roster is a team with nothing planned.
        (teams ?? [aTeam()]).map((t) => ({ ...noPlan, ...t })),
  };
}

/** The plan fields of a team with nothing planned. */
const noPlan = {
  workStreams: [],
  events: [],
  sprints: [],
  connector: null,
  sync: null,
  sprintLengthDays: 14,
  catalog: null,
} satisfies Omit<Team, keyof Roster>;
