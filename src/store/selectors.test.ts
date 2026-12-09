import { describe, expect, it } from 'vitest';
import { selBacklogItems, selDirtyCount, selItem, selItemsFor, selItemsForStream, selRelease, selReleases, selTeam, selUnassignedItems } from './store';
import { aMember, aRelease, aRoster, aState, anItem } from '../test/factories';
import type { AppState, Release, Roster, WorkItem } from '../types';

const roster = (id: string): Roster =>
  aRoster({ id, name: `Team ${id}`, velocity: 20, members: [aMember({ id: `m_${id}`, name: 'Alice' })] });

// Each team's plan, stated as a release; the team takes the release's id.
const release = (id: string): Release =>
  aRelease({ id, name: `Release ${id}`, teamId: id });

const item = (id: string, releaseId: string, wsId = 'ws1', dirty: string[] = []): WorkItem =>
  anItem({ id, teamId: releaseId, workStreamId: wsId, sprintId: null, key: `K-${id}`, points: 1, dirtyFields: dirty });

const state = (over: Partial<AppState> = {}): AppState =>
  aState({ teams: [roster('r1'), roster('r2')], releases: [release('r1'), release('r2')], ...over });

describe('selTeam', () => {
  it('returns the matching team', () => {
    expect(selTeam(state(), 'r1')?.id).toBe('r1');
    expect(selTeam(state(), 'r2')?.id).toBe('r2');
  });

  it('returns undefined for an unknown id', () => {
    expect(selTeam(state(), 'nope')).toBeUndefined();
  });

  it('returns undefined for undefined id', () => {
    expect(selTeam(state(), undefined)).toBeUndefined();
  });
});

describe('selRelease', () => {
  it('returns the matching release', () => {
    expect(selRelease(state(), 'r1')?.id).toBe('r1');
  });

  it('returns undefined for an unknown id', () => {
    expect(selRelease(state(), 'nope')).toBeUndefined();
  });

  it('returns undefined for undefined id', () => {
    expect(selRelease(state(), undefined)).toBeUndefined();
  });

  it("is the team's plan under the team's id, and the same object until the team changes", () => {
    const s = state();
    const r = selRelease(s, 'r1')!;
    expect(r).toMatchObject({ id: 'r1', teamId: 'r1', name: 'Team r1', sprints: s.teams[0].sprints });
    expect(selRelease(s, 'r1')).toBe(r);
    const renamed = { ...s, teams: [{ ...s.teams[0], name: 'Renamed' }, s.teams[1]] };
    expect(selRelease(renamed, 'r1')?.name).toBe('Renamed');
  });
});

describe('selReleases', () => {
  it('lists the teams with a plan, leaving out a bare roster', () => {
    const bare = { ...state().teams[0], id: 'bare', sprints: [], workStreams: [], connector: null };
    const s = state();
    expect(selReleases({ ...s, teams: [...s.teams, bare] }).map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('lists a connected team before its first sync — the calendar is on its way', () => {
    const s = state();
    const waiting = { ...s.teams[0], id: 'new', sprints: [], connector: { type: 'acme', config: {} } };
    expect(selReleases({ ...s, teams: [waiting] }).map((r) => r.id)).toEqual(['new']);
  });
});

describe('selItemsFor', () => {
  it('returns only items belonging to the given release', () => {
    const items = [item('i1', 'r1'), item('i2', 'r1'), item('i3', 'r2')];
    const result = selItemsFor(state({ items }), 'r1');
    expect(result).toHaveLength(2);
    expect(result.every((i) => i.teamId === 'r1')).toBe(true);
  });

  it('returns empty for a release with no items', () => {
    expect(selItemsFor(state({ items: [] }), 'r1')).toHaveLength(0);
  });
});

describe('selItemsForStream', () => {
  it('returns items filtered by both release and work stream', () => {
    const items = [item('i1', 'r1', 'ws1'), item('i2', 'r1', 'ws2'), item('i3', 'r2', 'ws1')];
    const result = selItemsForStream(state({ items }), 'r1', 'ws1');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('i1');
  });

  it('returns empty when no items match both filters', () => {
    const items = [item('i1', 'r1', 'ws1')];
    expect(selItemsForStream(state({ items }), 'r1', 'ws_none')).toHaveLength(0);
    expect(selItemsForStream(state({ items }), 'r_none', 'ws1')).toHaveLength(0);
  });
});

describe('selUnassignedItems', () => {
  // Unassigned = on this team's plan with no work stream. The build an item landed
  // in no longer matters (schema v35): nothing is "carried in" to a team's plan.
  it('returns the team\'s items without a work stream, whatever build they landed in', () => {
    const items = [
      { ...item('i1', 'r1'), workStreamId: null },                       // no stream — unassigned
      item('i2', 'r1', 'ws1'),                                          // in a stream — not unassigned
      { ...item('i3', 'r1'), workStreamId: null, build: '263' },        // landed in 263, no stream — unassigned
      { ...item('i4', 'r2'), workStreamId: null },                      // other team
    ];
    const result = selUnassignedItems(state({ items }), 'r1');
    expect(result.map((i) => i.id)).toEqual(['i1', 'i3']);
  });

  it('returns empty when every item has a stream', () => {
    const items = [item('i1', 'r1', 'ws1'), item('i2', 'r1', 'ws2')];
    expect(selUnassignedItems(state({ items }), 'r1')).toHaveLength(0);
  });
});

describe('selBacklogItems', () => {
  // Backlog = every incomplete item in the release, regardless of build/stream.
  it('returns incomplete items across streams, no-stream, and carried-in builds', () => {
    const items = [
      item('i1', 'r1', 'ws1'),                                          // in a stream
      { ...item('i2', 'r1'), workStreamId: null },                      // no stream
      { ...item('i3', 'r1'), workStreamId: null, build: '263' },        // carried-in, no stream
      { ...item('i4', 'r1'), status: 'Complete' as const },             // complete — excluded
      item('i5', 'r2'),                                                 // other release
    ];
    const result = selBacklogItems(state({ items }), 'r1');
    expect(result.map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);
  });

  it('returns empty when all items are complete', () => {
    const items = [{ ...item('i1', 'r1'), status: 'Complete' as const }];
    expect(selBacklogItems(state({ items }), 'r1')).toHaveLength(0);
  });
});

describe('selItem', () => {
  it('returns the item with the given id', () => {
    const items = [item('i1', 'r1'), item('i2', 'r1')];
    expect(selItem(state({ items }), 'i2')?.id).toBe('i2');
  });

  it('returns undefined for an unknown id', () => {
    expect(selItem(state({ items: [] }), 'nope')).toBeUndefined();
  });
});

describe('selDirtyCount', () => {
  // selDirtyCount only counts synced items (externalId !== null) with dirty fields —
  // these are the only ones eligible for push-back to the external system.
  const syncedDirty = (id: string, releaseId: string, dirty: string[]): WorkItem => ({
    ...item(id, releaseId, 'ws1', dirty), externalId: `EXT-${id}`,
  });

  it('counts synced items with at least one dirty field for the given release', () => {
    const items = [
      syncedDirty('i1', 'r1', ['points']),
      syncedDirty('i2', 'r1', ['sprint', 'points']),
      item('i3', 'r1', 'ws1', []),          // clean — not counted
      syncedDirty('i4', 'r2', ['points']),   // different release — not counted
      item('i5', 'r1', 'ws1', ['points']),   // local (no externalId) — not counted
    ];
    expect(selDirtyCount(state({ items }), 'r1')).toBe(2);
  });

  it('returns 0 when no items are dirty', () => {
    const items = [item('i1', 'r1'), item('i2', 'r1')];
    expect(selDirtyCount(state({ items }), 'r1')).toBe(0);
  });

  it('returns 0 for a release with no items', () => {
    expect(selDirtyCount(state({ items: [] }), 'r1')).toBe(0);
  });
});
