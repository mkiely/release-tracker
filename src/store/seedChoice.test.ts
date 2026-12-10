// @vitest-environment jsdom
//
// The v33 → v34 move: each team continues from ONE of its releases
// (docs/team-timeline.md "Migration"). jsdom only for adoptSeedChoice, which moves
// the per-release preferences that live in their own localStorage keys.

import { beforeEach, describe, expect, it } from 'vitest';
import { defaultSeedChoice, finishSeedChoice, migrateToTeams, needsSeedChoice, seedCandidates } from './seedChoice';
import { adoptSeedChoice } from './storage';
import { FacetPrefs } from './facetPrefs';
import { ExportScopePrefs } from './exportScope';
import { aLegacyItem, aRelease, aRoster, aSprint, aState, aStream, aSyncedItem } from '../test/factories';
import type { AwaitingSeed, Release, SprintReading } from '../types';

const core = aRoster({ id: 'team_core', name: 'Core', velocity: 30 });

/** A release of `core` starting on `startISO`, with one sprint and one stream of its own. */
const rel = (id: string, startISO: string, over: Partial<Release> = {}): Release =>
  aRelease({
    id,
    name: id,
    teamId: core.id,
    startISO,
    sprints: [aSprint({ id: `${id}_sp1`, startISO, endISO: startISO })],
    workStreams: [aStream({ id: `${id}_ws`, name: `${id} stream` })],
    ...over,
  });

const parked = (over: Partial<AwaitingSeed> = {}): AwaitingSeed => ({ teams: [core], releases: [], items: [], ...over });

describe('seedCandidates', () => {
  it('groups releases by team, newest first, then a group per teamless release', () => {
    const seed = parked({
      releases: [rel('old', '2026-01-05'), rel('new', '2026-04-13'), rel('orphan', '2026-02-02', { teamId: 'gone' })],
    });
    expect(seedCandidates(seed).map((g) => [g.key, g.releases.map((r) => r.id)])).toEqual([
      ['team_core', ['new', 'old']],
      ['release:orphan', ['orphan']],
    ]);
  });

  it('breaks a same-day tie toward the release created later', () => {
    const seed = parked({ releases: [rel('first', '2026-04-13'), rel('second', '2026-04-13')] });
    expect(defaultSeedChoice(seed)).toEqual({ team_core: 'second' });
  });

  it('asks only when some team has more than one release', () => {
    expect(needsSeedChoice(parked({ releases: [rel('only', '2026-04-13')] }))).toBe(false);
    expect(needsSeedChoice(parked({ releases: [rel('a', '2026-01-05'), rel('b', '2026-04-13')] }))).toBe(true);
  });
});

describe('migrateToTeams', () => {
  it("moves a team's only release onto the team, verbatim", () => {
    const only = rel('only', '2026-04-13', { codeFreezeISO: '2026-05-01' });
    const item = aLegacyItem({ id: 'it1', releaseId: 'only', workStreamId: 'only_ws', sprintId: 'only_sp1' });
    const out = migrateToTeams(parked({ releases: [only], items: [item] }));

    expect(out.teams).toHaveLength(1);
    expect(out.teams[0]).toMatchObject({
      id: 'team_core',
      name: 'Core',
      velocity: 30,
      sprints: only.sprints,
    });
    // A team has no plan-wide freeze: the release's lands on its streams.
    expect(out.teams[0]).not.toHaveProperty('codeFreezeISO');
    expect(out.teams[0].workStreams).toEqual(only.workStreams.map((ws) => ({ ...ws, codeFreezeISO: '2026-05-01' })));
    // Stream and sprint ids are the release's own, so the item's refs still resolve.
    const { releaseId: _releaseId, ...fields } = item;
    expect(out.items).toEqual([{ ...fields, teamId: 'team_core' }]);
    expect(out.redirects).toEqual({ only: 'team_core' });
    expect(out.seeded).toEqual({ only: 'team_core' });
  });

  it('continues from an older release when that is the choice, and leaves the newer one behind', () => {
    const older = rel('older', '2026-01-05');
    const newer = rel('newer', '2026-04-13');
    const out = migrateToTeams(
      parked({
        releases: [older, newer],
        items: [aLegacyItem({ id: 'o', releaseId: 'older' }), aLegacyItem({ id: 'n', releaseId: 'newer' })],
      }),
      { team_core: 'older' },
    );
    expect(out.teams[0].sprints.map((s) => s.id)).toEqual(['older_sp1']);
    expect(out.teams[0].workStreams.map((w) => w.id)).toEqual(['older_ws']);
    expect(out.items.map((i) => i.id)).toEqual(['o']);
    // Both old ids lead to the team; only the chosen one's preferences move.
    expect(out.redirects).toEqual({ older: 'team_core', newer: 'team_core' });
    expect(out.seeded).toEqual({ older: 'team_core' });
  });

  it("keeps only the seed's sprints when two releases' calendars overlap", () => {
    const a = rel('a', '2026-04-13', {
      sprints: [aSprint({ id: 'a1', startISO: '2026-04-13', endISO: '2026-04-26' }), aSprint({ id: 'a2', startISO: '2026-04-27', endISO: '2026-05-10' })],
    });
    const b = rel('b', '2026-04-27', {
      sprints: [aSprint({ id: 'b1', startISO: '2026-04-27', endISO: '2026-05-10', daysOff: 2 })],
    });
    const out = migrateToTeams(parked({ releases: [a, b] }));
    // b is the newer, so the default; a's overlapping sprint does not come along.
    expect(out.teams[0].sprints.map((s) => [s.id, s.daysOff])).toEqual([['b1', 2]]);
  });

  it('makes a teamless release a team of its own, named after it', () => {
    const imported = rel('imp', '2026-04-13', { teamId: '', connector: { type: 'acme', config: {} } });
    const out = migrateToTeams(parked({ teams: [], releases: [imported], items: [aLegacyItem({ id: 'x', releaseId: 'imp' })] }));
    expect(out.teams).toHaveLength(1);
    expect(out.teams[0]).toMatchObject({ id: 'team_imp', name: 'imp', members: [], velocity: 0, connector: { type: 'acme', config: {} } });
    expect(out.items[0].teamId).toBe('team_imp');
    expect(out.redirects).toEqual({ imp: 'team_imp' });
  });

  it('keeps a team with no release, with an empty plan', () => {
    const out = migrateToTeams(parked());
    expect(out.teams).toEqual([expect.objectContaining({ id: 'team_core', sprints: [], workStreams: [], connector: null })]);
    expect(out.items).toEqual([]);
  });

  it('carries unpushed edits and pending creates over untouched', () => {
    const dirty = { ...aSyncedItem({ id: 'd', points: 8, syncedValues: { points: 5 }, dirtyFields: ['points'] }), releaseId: 'r' };
    const { teamId: _t, ...dirtyLegacy } = dirty;
    const created = aLegacyItem({ id: 'c', releaseId: 'r', externalId: null, key: 'NEW-1' });
    const out = migrateToTeams(parked({ releases: [rel('r', '2026-04-13')], items: [dirtyLegacy, created] }));
    expect(out.items.find((i) => i.id === 'd')).toMatchObject({ points: 8, dirtyFields: ['points'], syncedValues: { points: 5 }, externalId: 'EXT-1' });
    expect(out.items.find((i) => i.id === 'c')).toMatchObject({ externalId: null, key: 'NEW-1' });
  });

  it('carries the recorded history: readings, planned velocity, blocked-since', () => {
    const reading: SprintReading = { dateISO: '2026-04-13', contributingCount: 2, items: [], streams: [] };
    const r = rel('r', '2026-04-13', {
      sprints: [aSprint({ id: 'sp', plannedVelocity: 28, opening: reading, closing: { ...reading, dateISO: '2026-04-26' } })],
    });
    const blocked = aLegacyItem({ id: 'b', releaseId: 'r', status: 'Blocked', blockedSinceISO: '2026-04-20' });
    const out = migrateToTeams(parked({ releases: [r], items: [blocked] }));
    expect(out.teams[0].sprints[0]).toMatchObject({ plannedVelocity: 28, opening: reading, closing: { dateISO: '2026-04-26' } });
    expect(out.items[0].blockedSinceISO).toBe('2026-04-20');
  });

  it('falls back to the newest release for a group the choice leaves out', () => {
    const out = migrateToTeams(parked({ releases: [rel('a', '2026-01-05'), rel('b', '2026-04-13')] }), { someone_else: 'x' });
    expect(out.seeded).toEqual({ b: 'team_core' });
  });
});

describe('finishSeedChoice', () => {
  it('applies the choice, records the redirects and clears the parked data', () => {
    const state = aState({
      teams: [],
      meta: { lastSyncISO: null, releaseRedirects: { ancient: 'team_x' } },
      awaitingSeed: parked({ releases: [rel('a', '2026-01-05'), rel('b', '2026-04-13')] }),
    });
    const { state: next, seeded } = finishSeedChoice(state, { team_core: 'a' });
    expect(next.awaitingSeed).toBeNull();
    expect(next.teams.map((t) => t.id)).toEqual(['team_core']);
    expect(next.meta.releaseRedirects).toEqual({ ancient: 'team_x', a: 'team_core', b: 'team_core' });
    expect(seeded).toEqual({ a: 'team_core' });
  });

  it('returns the state as it is when nothing is parked', () => {
    const state = aState();
    expect(finishSeedChoice(state, {}).state).toBe(state);
  });
});

describe('adoptSeedChoice', () => {
  beforeEach(() => localStorage.clear());

  it("moves the chosen release's preferences to its team, list-screen variants too, and no others", () => {
    FacetPrefs.set('a', 'build', ['264.3']);
    FacetPrefs.set('a:backlog', 'status', ['Blocked']);
    FacetPrefs.set('b', 'build', ['999']);
    ExportScopePrefs.set('a', 'filters');
    const state = aState({ teams: [], awaitingSeed: parked({ releases: [rel('a', '2026-01-05'), rel('b', '2026-04-13')] }) });

    adoptSeedChoice(state, { team_core: 'a' });

    expect(FacetPrefs.get('team_core')).toEqual({ build: ['264.3'] });
    expect(FacetPrefs.get('team_core:backlog')).toEqual({ status: ['Blocked'] });
    expect(FacetPrefs.get('a')).toEqual({});
    // The release left behind keeps its own (harmless; nothing reads it any more).
    expect(FacetPrefs.get('b')).toEqual({ build: ['999'] });
    expect(ExportScopePrefs.get('team_core', true)).toBe('filters');
  });
});
