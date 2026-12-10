import { describe, expect, it } from 'vitest';
import { migrate as runMigrate, stampBlockedSince, stampSprintReadings, stampSprints } from './store';
import type { PersistedState } from './migrate';
import { selPlans } from './selectors';
import { SCHEMA_VERSION, type AppState, type LegacyAppState } from '../types';
import { aRelease, aSprint, aState, aStream, aTeamOf, anItem } from '../test/factories';

/** Every step up to v33 ends with the data parked for the seed choice (v34), and
 *  these tests are about what each step left — so they read the parked v33 shape:
 *  rosters, releases and release-scoped items, at the current version. */
const migrate = (persisted: PersistedState): LegacyAppState | null => {
  const s = runMigrate(persisted);
  if (!s) return null;
  if (!s.awaitingSeed) throw new Error('expected the migration to park its data for the seed choice');
  return { version: s.version, meta: s.meta, ...s.awaitingSeed };
};

/** Read a field the current types no longer declare — for asserting a migration
 *  actually dropped it, rather than merely stopping reading it. */
const removed = (o: object, key: string): unknown => (o as Record<string, unknown>)[key];

// Minimal v1 release — no connector/sync fields.
const v1Release = () => ({
  id: 'r1', name: 'Orion 2.0', startISO: '2026-04-13', teamId: 't1',
  workStreams: [], events: [], sprints: [], externalId: null,
});

// Minimal v2 release — has connector/sync, sprints use numeric `n`.
const v2Sprint = (n: number) => ({
  n, name: `Sprint ${n}`, startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null,
});

const v2Release = () => ({
  ...v1Release(), connector: null, sync: null,
  sprints: [v2Sprint(1), v2Sprint(2)],
});

// Minimal v3 item — no assignedMemberId / dirtyFields.
const v3Item = () => ({
  id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintId: 'sp_x',
  key: 'K-1', subject: 'S', description: '', status: 'Active', points: 3, externalId: null,
});

// Minimal v4 item — no build field.
const v4Item = () => ({
  ...v3Item(), assignedMemberId: null, dirtyFields: [],
});

// Minimal v6 item — has build, no descriptionFormat.
const v6Item = () => ({
  ...v4Item(), build: null,
});

describe('migrate — v1 → current', () => {
  const v1 = { version: 1, teams: [], releases: [v1Release()], items: [], meta: { lastSyncISO: null } };

  it('reaches the current schema version', () => {
    expect(migrate(v1)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds connector: null and sync: null to releases', () => {
    const next = migrate(v1)!;
    expect(next.releases[0].connector).toBeNull();
    expect(next.releases[0].sync).toBeNull();
  });

  it('preserves existing connector value when already set', () => {
    const withConn = {
      ...v1,
      releases: [{ ...v1Release(), connector: { type: 'acme', config: {} } }],
    };
    const next = migrate(withConn)!;
    expect(next.releases[0].connector).toEqual({ type: 'acme', config: {} });
  });
});

describe('migrate — v2 → current', () => {
  const v2Item = (sprintN: number) => ({
    id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintN,
    key: 'K-1', subject: 'S', description: '', status: 'Active', points: 3, externalId: null,
  });

  const v2 = {
    version: 2, teams: [], meta: { lastSyncISO: null },
    releases: [v2Release()],
    items: [v2Item(1), { ...v2Item(2), id: 'it2', key: 'K-2' }],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v2)?.version).toBe(SCHEMA_VERSION);
  });

  it('replaces sprint positional n with a string id', () => {
    const next = migrate(v2)!;
    const sprints = next.releases[0].sprints;
    expect(sprints).toHaveLength(2);
    expect(typeof sprints[0].id).toBe('string');
    expect(removed(sprints[0], 'n')).toBeUndefined();
  });

  it('rewires item sprintId to match the new sprint string id', () => {
    const next = migrate(v2)!;
    const sprint1Id = next.releases[0].sprints[0].id;
    const sprint2Id = next.releases[0].sprints[1].id;
    expect(next.items[0].sprintId).toBe(sprint1Id);
    expect(next.items[1].sprintId).toBe(sprint2Id);
    expect(removed(next.items[0], 'sprintN')).toBeUndefined();
  });

  it('maps sprintN 0 (backlog) to sprintId null', () => {
    const v2WithBacklog = {
      ...v2,
      items: [{ ...v2Item(0), id: 'it_bl', key: 'BL-1' }],
    };
    const next = migrate(v2WithBacklog)!;
    expect(next.items[0].sprintId).toBeNull();
  });

  it('adds assignedMemberId: null and dirtyFields: [] to items', () => {
    const next = migrate(v2)!;
    expect(next.items[0].assignedMemberId).toBeNull();
    expect(next.items[0].dirtyFields).toEqual([]);
  });
});

describe('migrate — v3 → current', () => {
  const v3 = {
    version: 3, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [{ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null }] }],
    items: [v3Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v3)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds assignedMemberId: null to items that lack it', () => {
    const next = migrate(v3)!;
    expect(next.items[0].assignedMemberId).toBeNull();
  });

  it('adds dirtyFields: [] to items that lack it', () => {
    const next = migrate(v3)!;
    expect(next.items[0].dirtyFields).toEqual([]);
  });

  it('preserves existing assignedMemberId when already set', () => {
    const v3WithAssignee = { ...v3, items: [{ ...v3Item(), assignedMemberId: 'm1' }] };
    const next = migrate(v3WithAssignee)!;
    expect(next.items[0].assignedMemberId).toBe('m1');
  });
});

describe('migrate — v4 → current', () => {
  const v4 = {
    version: 4, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [{ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null }] }],
    items: [v4Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v4)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds build: null to items that lack it', () => {
    const next = migrate(v4)!;
    expect(next.items[0].build).toBeNull();
  });

  it('preserves an existing build value when already set', () => {
    const v4WithBuild = { ...v4, items: [{ ...v4Item(), build: 'Orion 1.5' }] };
    const next = migrate(v4WithBuild)!;
    expect(next.items[0].build).toBe('Orion 1.5');
  });

  it('sets build: null on every item when multiple items are present', () => {
    const v4Multi = { ...v4, items: [v4Item(), { ...v4Item(), id: 'it2', key: 'K-2' }] };
    const next = migrate(v4Multi)!;
    expect(next.items.every((i) => i.build === null)).toBe(true);
  });
});

describe('migrate — v6 → current', () => {
  const sp = { id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null };
  const v6 = {
    version: 6, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [sp] }],
    items: [v6Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v6)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds descriptionFormat: text to items that lack it', () => {
    const next = migrate(v6)!;
    expect(next.items[0].descriptionFormat).toBe('text');
  });

  it('preserves an existing descriptionFormat: html when already set', () => {
    const v6WithHtml = { ...v6, items: [{ ...v6Item(), descriptionFormat: 'html' }] };
    const next = migrate(v6WithHtml)!;
    expect(next.items[0].descriptionFormat).toBe('html');
  });

  it('sets descriptionFormat on every item when multiple items are present', () => {
    const v6Multi = { ...v6, items: [v6Item(), { ...v6Item(), id: 'it2', key: 'K-2' }] };
    const next = migrate(v6Multi)!;
    expect(next.items.every((i) => i.descriptionFormat === 'text')).toBe(true);
  });
});

// Minimal v7 item — has descriptionFormat, no itemType.
const v7Item = () => ({
  ...v6Item(), descriptionFormat: 'text' as const,
});
// Minimal v7 team member — no nonContributing.
const v7Member = () => ({ id: 'm1', name: 'Alice', externalId: null });

describe('migrate — v7 → current', () => {
  const sp = { id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null };
  const v7 = {
    version: 7,
    teams: [{ id: 't1', name: 'Team', velocity: 30, externalId: null, members: [v7Member()] }],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [sp] }],
    items: [v7Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v7)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds itemType: null to items that lack it', () => {
    const next = migrate(v7)!;
    expect(next.items[0].itemType).toBeNull();
  });

  it('adds nonContributing: false to members that lack it', () => {
    const next = migrate(v7)!;
    expect(next.teams[0].members[0].nonContributing).toBe(false);
  });

  it('preserves an existing nonContributing: true when already set', () => {
    const v7WithNonContrib = {
      ...v7,
      teams: [{ ...v7.teams[0], members: [{ ...v7Member(), nonContributing: true }] }],
    };
    const next = migrate(v7WithNonContrib)!;
    expect(next.teams[0].members[0].nonContributing).toBe(true);
  });
});

// Minimal v8 item — has all v8 fields, uses legacy 'Active' status.
const v8Item = () => ({
  ...v7Item(), itemType: null,
});
// Minimal v8 member — has nonContributing.
const v8Member = () => ({ ...v7Member(), nonContributing: false });

describe('migrate — v8 → current', () => {
  const sp = { id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null };
  const v8 = {
    version: 8,
    teams: [{ id: 't1', name: 'Team', velocity: 30, externalId: null, members: [v8Member()] }],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [sp] }],
    items: [v8Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v8)?.version).toBe(SCHEMA_VERSION);
  });

  it("renames 'Active' status to 'In Progress'", () => {
    const next = migrate(v8)!;
    expect(next.items[0].status).toBe('In Progress');
  });

  it('leaves other statuses unchanged', () => {
    const mixed = {
      ...v8,
      items: [
        { ...v8Item(), status: 'Not Started' },
        { ...v8Item(), id: 'it2', key: 'K-2', status: 'Blocked' },
        { ...v8Item(), id: 'it3', key: 'K-3', status: 'Complete' },
        { ...v8Item(), id: 'it4', key: 'K-4', status: 'Active' },
      ],
    };
    const next = migrate(mixed)!;
    expect(next.items.map((i) => i.status)).toEqual(['Not Started', 'Blocked', 'Complete', 'In Progress']);
  });
});

describe('migrate — v9 → current', () => {
  const v9 = {
    version: 9,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), workStreams: [{ id: 'ws1', name: 'API', externalId: null }] }],
    items: [],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v9)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds engineersRequired: null to work streams that lack it', () => {
    const next = migrate(v9)!;
    expect(next.releases[0].workStreams[0].engineersRequired).toBeNull();
  });

  it('preserves an existing engineersRequired value', () => {
    const withVal = {
      ...v9,
      releases: [{ ...v2Release(), workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: 3 }] }],
    };
    const next = migrate(withVal)!;
    expect(next.releases[0].workStreams[0].engineersRequired).toBe(3);
  });
});

describe('migrate — v10 → current', () => {
  const sp = { id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null };
  // Minimal v10 item — all v10 fields, no syncedValues.
  const v10Item = (over: Record<string, unknown> = {}) => ({
    ...v8Item(), itemType: null, status: 'Not Started', sprintId: 'sp1', points: 3, ...over,
  });
  const v10 = {
    version: 10,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: null }], sprints: [sp] }],
    items: [v10Item({ externalId: 'EXT-1' })],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v10)?.version).toBe(SCHEMA_VERSION);
  });

  it('seeds syncedValues from the current value for synced items', () => {
    const next = migrate(v10)!;
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: 'sp1' });
  });

  it('sets syncedValues null for local items (no externalId)', () => {
    const local = { ...v10, items: [v10Item({ externalId: null })] };
    const next = migrate(local)!;
    expect(next.items[0].syncedValues).toBeNull();
  });

  it('preserves an existing syncedValues when already set', () => {
    const withVal = { ...v10, items: [v10Item({ externalId: 'EXT-1', syncedValues: { points: 8, sprintId: null } })] };
    const next = migrate(withVal)!;
    expect(next.items[0].syncedValues).toEqual({ points: 8, sprint: null });
  });
});

describe('migrate — v11 → current', () => {
  const v11 = {
    version: 11,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: null }] }],
    items: [],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v11)?.version).toBe(SCHEMA_VERSION);
  });

  // v12 added a stream `build`; v35 dropped it again (team sync), so whatever this
  // step wrote never reaches the current shape.
  it('ends with no stream build, whether or not one was stored', () => {
    expect(removed(migrate(v11)!.releases[0].workStreams[0], 'build')).toBeUndefined();
    const withBuild = {
      ...v11,
      releases: [{ ...v2Release(), workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: null, build: 'Orion 1.5' }] }],
    };
    expect(removed(migrate(withBuild)!.releases[0].workStreams[0], 'build')).toBeUndefined();
  });
});

describe('migrate — v12 → current', () => {
  const v12Ws = (over: Record<string, unknown> = {}) => ({
    id: 'ws1', name: 'API', externalId: null, engineersRequired: null, build: null, ...over,
  });
  const v12Item = (over: Record<string, unknown> = {}) => ({
    id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintId: null,
    key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3,
    externalId: null, assignedMemberId: null, build: null, dirtyFields: [],
    syncedValues: null, itemType: null, ...over,
  });
  const v12 = {
    version: 12,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], workStreams: [v12Ws()] }],
    items: [v12Item()],
  };

  it('reaches the current schema version', () => {
    expect(migrate(v12)?.version).toBe(SCHEMA_VERSION);
  });

  it('adds attributes: {} to items and work streams that lack it', () => {
    const next = migrate(v12)!;
    expect(next.items[0].attributes).toEqual({});
    expect(next.releases[0].workStreams[0].attributes).toEqual({});
  });

  it('adds catalog: null to releases', () => {
    const next = migrate(v12)!;
    expect(next.releases[0].catalog).toBeNull();
  });

  it('preserves existing attributes when already set', () => {
    const withAttrs = {
      ...v12,
      items: [v12Item({ attributes: { severity: 'high' } })],
      releases: [{ ...v2Release(), sprints: [], workStreams: [v12Ws({ attributes: { area: 'payments' } })] }],
    };
    const next = migrate(withAttrs)!;
    expect(next.items[0].attributes).toEqual({ severity: 'high' });
    expect(next.releases[0].workStreams[0].attributes).toEqual({ area: 'payments' });
  });
});

describe('migrate — v13 → current', () => {
  const v13Item = (over: Record<string, unknown> = {}) => ({
    id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintId: 'sp1',
    key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3,
    externalId: 'EXT-1', assignedMemberId: null, build: null, dirtyFields: [],
    syncedValues: { points: 3, sprintId: 'sp1' }, itemType: null, attributes: {}, ...over,
  });
  const v13 = (items: unknown[]) => ({
    version: 13, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], catalog: null }],
    items,
  });

  it('renames the syncedValues sprintId key to sprint', () => {
    const next = migrate(v13([v13Item()]))!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: 'sp1' });
  });

  it('keeps a null baseline null (local items)', () => {
    const next = migrate(v13([v13Item({ externalId: null, syncedValues: null })]))!;
    expect(next.items[0].syncedValues).toBeNull();
  });

  it('passes an already-record-shaped baseline through unchanged', () => {
    const record = { points: 5, sprint: null, severity: 'high' };
    const next = migrate(v13([v13Item({ syncedValues: record })]))!;
    expect(next.items[0].syncedValues).toEqual(record);
  });
});

describe('migrate — v14 → current', () => {
  const v14Item = (over: Record<string, unknown> = {}) => ({
    id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintId: 'sp1',
    key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3,
    externalId: 'EXT-1', assignedMemberId: null, build: null, dirtyFields: [],
    syncedValues: { points: 3, sprint: 'sp1' }, itemType: null, attributes: {}, ...over,
  });
  const itemTypes = [{ id: 't1', label: 'Story', fields: [] }];
  const v14 = (catalog: unknown) => ({
    version: 14, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], catalog }],
    items: [v14Item()],
  });

  it('adds statusNative: null to items', () => {
    const next = migrate(v14(null))!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.items[0].statusNative).toBeNull();
  });

  it('wraps a bare itemTypes-array catalog into { itemTypes, statuses: [] } (v21 adds workStreamFields)', () => {
    const next = migrate(v14(itemTypes))!;
    expect(next.releases[0].catalog).toEqual({ itemTypes, statuses: [], workStreamFields: [] });
  });

  it('keeps a null catalog null and preserves an already-wrapped one', () => {
    expect(migrate(v14(null))!.releases[0].catalog).toBeNull();
    const wrapped = { itemTypes, statuses: [{ id: 'qa', label: 'QA', category: 'Under Review' }] };
    expect(migrate(v14(wrapped))!.releases[0].catalog).toEqual({ ...wrapped, workStreamFields: [] });
  });
});

describe('migrate — v15 → current', () => {
  const v15Item = (over: Record<string, unknown> = {}) => ({
    id: 'it1', releaseId: 'r1', workStreamId: 'ws1', sprintId: 'sp1',
    key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3,
    externalId: 'EXT-1', assignedMemberId: null, build: null, dirtyFields: [],
    syncedValues: { points: 3, sprint: 'sp1' }, itemType: null, attributes: {}, statusNative: null, ...over,
  });
  const v15Ws = (over: Record<string, unknown> = {}) => ({
    id: 'ws1', name: 'API', externalId: null, engineersRequired: null, build: null, attributes: {}, ...over,
  });
  const v15 = (over: { item?: Record<string, unknown>; ws?: Record<string, unknown> } = {}) => ({
    version: 15, teams: [], meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], catalog: null, workStreams: [v15Ws(over.ws)] }],
    items: [v15Item(over.item)],
  });

  it('adds externalUrl: null to items and work streams that lack it', () => {
    const next = migrate(v15())!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.items[0].externalUrl).toBeNull();
    expect(next.releases[0].workStreams[0].externalUrl).toBeNull();
  });

  it('preserves an existing externalUrl value', () => {
    const next = migrate(v15({
      item: { externalUrl: 'https://acme.test/browse/EXT-1' },
      ws: { externalUrl: 'https://acme.test/browse/EPIC-A' },
    }))!;
    expect(next.items[0].externalUrl).toBe('https://acme.test/browse/EXT-1');
    expect(next.releases[0].workStreams[0].externalUrl).toBe('https://acme.test/browse/EPIC-A');
  });
});

describe('migrate — v18 → current', () => {
  // One started sprint (past), one far-future one, no baselines yet. The test env
  // does not pin the clock, so the "future" sprint must stay comfortably ahead of
  // the real date — a 2026-07-01 sprint here started failing on 2026-07-01.
  const startedSp = { id: 'sp1', name: 'Sprint 1', startISO: '2026-06-01', endISO: '2026-06-14', daysOff: 0, externalId: null };
  const futureSp = { id: 'sp2', name: 'Sprint 2', startISO: '2100-07-01', endISO: '2100-07-14', daysOff: 0, externalId: null };
  const v18 = (over: { sprints?: unknown[] } = {}) => ({
    version: 18,
    teams: [{ id: 't1', name: 'Team', velocity: 30, externalId: null, members: [{ id: 'm1', name: 'A', externalId: null, nonContributing: false }] }],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprintLengthDays: 14, sprints: over.sprints ?? [startedSp, futureSp] }],
    items: [],
  });

  it('reaches the current schema version', () => {
    expect(migrate(v18())?.version).toBe(SCHEMA_VERSION);
  });

  it('stamps a started sprint with its derived velocity and leaves the future one null', () => {
    const next = migrate(v18())!;
    const [s1, s2] = next.releases[0].sprints;
    // 1 contributing member × 10 business days, full capacity → planned == team velocity (30).
    expect(s1.plannedVelocity).toBe(30);
    expect(s2.plannedVelocity).toBeNull();
  });

  it('preserves an already-stamped baseline', () => {
    const next = migrate(v18({ sprints: [{ ...startedSp, plannedVelocity: 17 }, futureSp] }))!;
    expect(next.releases[0].sprints[0].plannedVelocity).toBe(17);
  });
});

describe('migrate — v19 → current', () => {
  const v19 = (over: Record<string, unknown> = {}) => ({
    version: 19,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: 2, build: null, externalUrl: null, attributes: {}, ...over }] }],
    items: [],
  });

  it('reaches the current schema version', () => {
    expect(migrate(v19())?.version).toBe(SCHEMA_VERSION);
  });

  it('an unmuted v19 stream ends up planningState: open', () => {
    const next = migrate(v19())!;
    expect(next.releases[0].workStreams[0].planningState).toBe('open');
  });

  it('a v19 planningMuted: true stream ends up planningState: deferred', () => {
    const next = migrate(v19({ planningMuted: true }))!;
    expect(next.releases[0].workStreams[0].planningState).toBe('deferred');
  });
});

describe('migrate — v20 → current', () => {
  const v20 = (catalog: unknown) => ({
    version: 20,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], catalog }],
    items: [],
  });

  it('reaches the current schema version', () => {
    expect(migrate(v20(null))?.version).toBe(SCHEMA_VERSION);
  });

  it('keeps a null catalog null', () => {
    expect(migrate(v20(null))!.releases[0].catalog).toBeNull();
  });

  it('adds workStreamFields: [] to an existing catalog snapshot', () => {
    const next = migrate(v20({ itemTypes: [], statuses: [] }))!;
    expect(next.releases[0].catalog).toEqual({ itemTypes: [], statuses: [], workStreamFields: [] });
  });

  it('preserves existing workStreamFields', () => {
    const wsf = [{ key: 'track', kind: 'enum', filterable: true }];
    const next = migrate(v20({ itemTypes: [], statuses: [], workStreamFields: wsf }))!;
    expect(next.releases[0].catalog?.workStreamFields).toEqual(wsf);
  });
});

describe('migrate — v21 → current', () => {
  const v21 = () => ({
    version: 21,
    teams: [],
    meta: { lastSyncISO: null },
    releases: [{ ...v2Release(), sprints: [], workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: 2, planningMuted: false, build: null, externalUrl: null, attributes: {} }] }],
    items: [],
  });

  it('reaches the current schema version', () => {
    expect(migrate(v21())?.version).toBe(SCHEMA_VERSION);
  });

  it('adds codeFreezeISO: null to the release', () => {
    const next = migrate(v21())!;
    expect(next.releases[0].codeFreezeISO).toBeNull();
  });

  it('adds codeFreezeISO: null to work streams that lack it', () => {
    const next = migrate(v21())!;
    expect(next.releases[0].workStreams[0].codeFreezeISO).toBeNull();
  });
});

describe('migrate — v23 → current', () => {
  const v23 = () => ({
    version: 23,
    teams: [],
    releases: [],
    meta: { lastSyncISO: null },
    items: [
      { id: 'it1', releaseId: 'r1', workStreamId: null, sprintId: null, key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: null, externalId: 'EXT-1', assignedMemberId: null, build: null, externalUrl: null, dirtyFields: [], itemType: null },
    ],
  });

  it('reaches the current schema version', () => {
    expect(migrate(v23())?.version).toBe(SCHEMA_VERSION);
  });

  it('backfills pendingCreate: false on existing items', () => {
    const next = migrate(v23())!;
    expect(next.items[0].pendingCreate).toBe(false);
  });
});

describe('migrate — v24 → current', () => {
  const v24 = () => ({
    version: 24,
    teams: [],
    releases: [{ id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [], sprints: [], codeFreezeISO: null, externalId: null, connector: { type: 'acme', config: {} }, sync: null, sprintLengthDays: 14 }],
    items: [],
    meta: { lastSyncISO: null },
  });

  it('reaches the current schema version', () => {
    expect(migrate(v24())?.version).toBe(SCHEMA_VERSION);
  });

  it('leaves autoSyncMinutes unset (off by default)', () => {
    const next = migrate(v24())!;
    expect(next.releases[0].autoSyncMinutes ?? null).toBeNull();
  });
});

describe('migrate — v25 → current', () => {
  const v25 = (planningMuted: boolean) => ({
    version: 25,
    teams: [],
    releases: [{ id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: 2, planningMuted, build: null, externalUrl: null, attributes: {}, codeFreezeISO: null }], events: [], sprints: [], codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14 }],
    items: [],
    meta: { lastSyncISO: null },
  });

  it('reaches the current schema version', () => {
    expect(migrate(v25(false))?.version).toBe(SCHEMA_VERSION);
  });

  it('maps planningMuted: false → planningState: open', () => {
    const next = migrate(v25(false))!;
    expect(next.releases[0].workStreams[0].planningState).toBe('open');
    expect(removed(next.releases[0].workStreams[0], 'planningMuted')).toBeUndefined();
  });

  it('maps planningMuted: true → planningState: deferred', () => {
    const next = migrate(v25(true))!;
    expect(next.releases[0].workStreams[0].planningState).toBe('deferred');
  });
});

describe('migrate — v26 → current', () => {
  const v26 = () => ({
    version: 26,
    teams: [],
    releases: [{ id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [], sprints: [], codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14 }],
    items: [{ id: 'it1', releaseId: 'r1', workStreamId: null, sprintId: null, key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3, externalId: null, assignedMemberId: null, build: null, externalUrl: null, dirtyFields: [], syncedValues: null, itemType: null, attributes: {} }],
    meta: { lastSyncISO: null },
  });

  it('reaches the current schema version', () => {
    expect(migrate(v26())?.version).toBe(SCHEMA_VERSION);
  });

  it('backfills item timestamps to null — no history exists to reconstruct', () => {
    const next = migrate(v26())!;
    expect(next.items[0].createdISO).toBeNull();
    expect(next.items[0].updatedISO).toBeNull();
  });
});

describe('migrate — v27 → current', () => {
  const v27 = (syncedValues: Record<string, unknown> | null) => ({
    version: 27,
    teams: [],
    releases: [{ id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [], sprints: [], codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14 }],
    items: [{ id: 'it1', releaseId: 'r1', workStreamId: null, sprintId: 'sp_2', key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3, externalId: 'EXT-1', assignedMemberId: null, build: null, externalUrl: null, dirtyFields: [], syncedValues, itemType: null, attributes: {}, createdISO: null, updatedISO: null }],
    meta: { lastSyncISO: null },
  });

  it('reaches the current schema version', () => {
    expect(migrate(v27(null))?.version).toBe(SCHEMA_VERSION);
  });

  // The seed minted 'sprintId' long after v14 renamed it, and seeded state was
  // stamped current — so it never met that step. Everywhere the baseline is read by
  // name, the stale key reads as no baseline at all.
  it("re-keys a stale 'sprintId' baseline to 'sprint'", () => {
    const next = migrate(v27({ points: 3, sprintId: 'sp_1' }))!;
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: 'sp_1' });
  });

  it('preserves a null sprint baseline through the re-key', () => {
    const next = migrate(v27({ points: 3, sprintId: null }))!;
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: null });
  });

  it('leaves an already-correct baseline untouched', () => {
    const next = migrate(v27({ points: 3, sprint: 'sp_1', severity: 'low' }))!;
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: 'sp_1', severity: 'low' });
  });

  it('keeps the good baseline when both keys are somehow present', () => {
    const next = migrate(v27({ points: 3, sprint: 'sp_good', sprintId: 'sp_stale' }))!;
    expect(next.items[0].syncedValues).toEqual({ points: 3, sprint: 'sp_good' });
  });

  it('leaves a local item without a baseline alone', () => {
    const next = migrate(v27(null))!;
    expect(next.items[0].syncedValues).toBeNull();
  });
});

describe('migrate — v28 → current', () => {
  const v28 = () => ({
    version: 28,
    teams: [],
    releases: [{ id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [{ id: 'ws1', name: 'API', externalId: null, engineersRequired: 2, planningState: 'open', build: null, externalUrl: null, attributes: {}, codeFreezeISO: null }], events: [], sprints: [], codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14 }],
    items: [],
    meta: { lastSyncISO: null },
  });

  it('reaches the current schema version', () => {
    expect(migrate(v28())?.version).toBe(SCHEMA_VERSION);
  });

  it('backfills muted: false, so an upgrade never silently un-counts a stream', () => {
    const next = migrate(v28())!;
    expect(next.releases[0].workStreams[0].muted).toBe(false);
  });
});

describe('migrate — edge cases', () => {
  it('returns null for an unknown schema version', () => {
    const unknown = { version: 999, teams: [], items: [], builds: [], meta: { lastSyncISO: null } };
    expect(runMigrate(unknown)).toBeNull();
  });

  it('returns the state unchanged for the current version', () => {
    const current = { version: SCHEMA_VERSION, teams: [], items: [], builds: [], meta: { lastSyncISO: null } };
    expect(runMigrate(current)).toBe(current);
  });

  it('parks a v33 store for the seed choice rather than guessing one', () => {
    const v33 = { version: 33, teams: [], releases: [], items: [], meta: { lastSyncISO: '2026-11-01' } };
    expect(runMigrate(v33)).toEqual({
      version: SCHEMA_VERSION,
      teams: [],
      items: [],
      builds: [],
      meta: { lastSyncISO: '2026-11-01' },
      awaitingSeed: { teams: [], releases: [], items: [] },
    });
  });
});

describe('migrate v30 → v31 (createdBy)', () => {
  const v30 = () => ({
    version: 30,
    teams: [],
    releases: [],
    items: [{ id: 'it1', releaseId: 'r1', workStreamId: null, sprintId: null, key: 'K-1', subject: 'S', description: '', status: 'Not Started', points: 3, externalId: 'EXT-1', assignedMemberId: null, build: null, externalUrl: null, dirtyFields: [], syncedValues: null, itemType: null, attributes: {}, createdISO: null, updatedISO: null }],
    meta: { lastSyncISO: null },
  });

  it('backfills createdBy to null — no author was ever recorded', () => {
    const next = migrate(v30())!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.items[0].createdBy).toBeNull();
  });
});

describe('migrate v31 → v32 (sprint readings)', () => {
  const v31 = () => ({
    version: 31,
    teams: [],
    releases: [{
      id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [],
      sprints: [{ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null, plannedVelocity: 30 }],
      codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14,
    }],
    items: [],
    meta: { lastSyncISO: null },
  });

  it('starts every sprint unobserved — an elapsed sprint is never read after the fact', () => {
    const next = migrate(v31())!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.releases[0].sprints[0]).toMatchObject({ plannedVelocity: 30, opening: null, closing: null });
  });
});

describe('stampSprintReadings', () => {
  // sp1 runs 13–26 Apr, sp2 27 Apr – 10 May (the release factory's defaults).
  const state = (over: Parameters<typeof aState>[0] = {}): AppState =>
    aState({ teams: [aTeamOf(3, 30)], releases: [aRelease()], items: [anItem({ id: 'a', sprintId: 'sp1' })], ...over });
  const sprint = (s: AppState, idx = 0) => selPlans(s)[0].sprints[idx];
  const withStatus = (s: AppState, status: 'In Progress' | 'Complete'): AppState => ({
    ...s,
    items: s.items.map((i) => ({ ...i, status })),
  });

  it('reads only the sprint underway', () => {
    const out = stampSprintReadings(state(), '2026-04-15');
    expect(sprint(out).opening?.dateISO).toBe('2026-04-15');
    expect(sprint(out).closing?.dateISO).toBe('2026-04-15');
    expect(sprint(out, 1)).toMatchObject({ opening: null, closing: null });
  });

  it('leaves a sprint that started and ended between visits unobserved', () => {
    const out = stampSprintReadings(state(), '2026-04-28');
    expect(sprint(out)).toMatchObject({ opening: null, closing: null });
    expect(sprint(out, 1).opening).not.toBeNull();
  });

  it('returns the same reference when nothing has moved since today\'s reading', () => {
    const once = stampSprintReadings(state(), '2026-04-15');
    expect(stampSprintReadings(once, '2026-04-15')).toBe(once);
  });

  it('returns the same reference when no sprint is underway', () => {
    const s = state();
    expect(stampSprintReadings(s, '2026-06-01')).toBe(s);
  });

  it('lets the opening absorb the rest of its first day — planning happens on it', () => {
    const morning = stampSprintReadings(state(), '2026-04-13');
    const afternoon = stampSprintReadings(
      { ...morning, items: [...morning.items, anItem({ id: 'b', sprintId: 'sp1' })] },
      '2026-04-13',
    );
    expect(sprint(afternoon).opening?.items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('fixes the opening from the next day, while the closing follows every change', () => {
    const day1 = stampSprintReadings(state(), '2026-04-13');
    const day3 = stampSprintReadings(withStatus(day1, 'In Progress'), '2026-04-15');
    expect(sprint(day3).opening).toBe(sprint(day1).opening);
    expect(sprint(day3).closing).toMatchObject({ dateISO: '2026-04-15', items: [{ id: 'a', status: 'In Progress' }] });
  });

  it('re-dates an unchanged closing on a new day — freshness is part of the reading', () => {
    const day1 = stampSprintReadings(state(), '2026-04-13');
    const lastDay = stampSprintReadings(day1, '2026-04-26');
    expect(sprint(lastDay).closing?.dateISO).toBe('2026-04-26');
  });

  it('stops moving the closing once the sprint has ended', () => {
    const lastDay = stampSprintReadings(state(), '2026-04-26');
    const after = stampSprintReadings(withStatus(lastDay, 'Complete'), '2026-04-27');
    expect(sprint(after).closing).toBe(sprint(lastDay).closing);
    expect(sprint(after).closing?.items[0].status).toBe('Not Started');
  });

  it('keeps the closing as last seen even when the next sprint inherits its work', () => {
    const lastDay = stampSprintReadings(state(), '2026-04-26');
    // The connector rolls the unfinished item forward overnight.
    const rolled = { ...lastDay, items: lastDay.items.map((i) => ({ ...i, sprintId: 'sp2' })) };
    const next = stampSprintReadings(rolled, '2026-04-27');
    expect(sprint(next).closing?.items.map((i) => i.id)).toEqual(['a']);
    expect(sprint(next, 1).opening?.items.map((i) => i.id)).toEqual(['a']);
  });

  it('reads each release against its own items and team', () => {
    const other = aRelease({ id: 'rel_2', teamId: 'team_2', sprints: [aSprint({ id: 'spX' })] });
    const s = state({
      teams: [aTeamOf(3, 30), { ...aTeamOf(5, 50), id: 'team_2' }],
      releases: [aRelease(), other],
      items: [anItem({ id: 'a', sprintId: 'sp1' }), anItem({ id: 'x', teamId: 'rel_2', sprintId: 'spX' })],
    });
    const out = stampSprintReadings(s, '2026-04-15');
    expect(sprint(out).opening?.items.map((i) => i.id)).toEqual(['a']);
    expect(selPlans(out)[1].sprints[0].opening).toMatchObject({ contributingCount: 5, items: [{ id: 'x' }] });
  });
});

describe('stampSprints', () => {
  it('stamps the velocity baseline and the readings in one pass', () => {
    const s = aState({ teams: [aTeamOf(3, 30)], items: [anItem({ sprintId: 'sp1' })] });
    const out = stampSprints(s, '2026-04-15');
    expect(selPlans(out)[0].sprints[0].plannedVelocity).toBe(30);
    expect(selPlans(out)[0].sprints[0].opening).not.toBeNull();
  });
});

describe('stampBlockedSince', () => {
  it('stamps the first sighting, keeps it, and clears it when unblocked', () => {
    const blocked = aState({ items: [anItem({ id: 'a', status: 'Blocked' })] });
    const first = stampBlockedSince(blocked, '2026-04-15');
    expect(first.items[0].blockedSinceISO).toBe('2026-04-15');
    // A later observation of the same spell can only be later — the date stays.
    expect(stampBlockedSince(first, '2026-04-20')).toBe(first);
    const cleared = stampBlockedSince({ ...first, items: [{ ...first.items[0], status: 'In Progress' }] }, '2026-04-21');
    expect(cleared.items[0].blockedSinceISO).toBeNull();
  });

  it('runs as part of every observation', () => {
    const out = stampSprints(aState({ items: [anItem({ status: 'Blocked' })] }), '2026-04-15');
    expect(out.items[0].blockedSinceISO).toBe('2026-04-15');
  });
});

describe('migrate v32 → v33 (blockedSinceISO)', () => {
  const reading = (status: string) => ({
    dateISO: '2026-04-13', contributingCount: 2,
    items: [{ id: 'it1', key: 'K-1', points: 3, workStreamId: null, status }], streams: [],
  });
  const v32 = (status: string, readingStatus: string | null) => ({
    version: 32,
    teams: [],
    releases: [{
      id: 'r1', name: 'R', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [],
      sprints: [{ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 0, externalId: null, plannedVelocity: 30,
        opening: readingStatus ? reading(readingStatus) : null, closing: null }],
      codeFreezeISO: null, externalId: null, connector: null, sync: null, sprintLengthDays: 14,
    }],
    items: [{ id: 'it1', releaseId: 'r1', workStreamId: null, sprintId: 'sp1', key: 'K-1', subject: 'S', description: '', status, points: 3, externalId: null, assignedMemberId: null, build: null, externalUrl: null, dirtyFields: [], itemType: null, createdISO: null, updatedISO: null, createdBy: null }],
    meta: { lastSyncISO: null },
  });

  it('backfills a Blocked item from its readings — observation only, no clock', () => {
    expect(migrate(v32('Blocked', 'Blocked'))!.items[0].blockedSinceISO).toBe('2026-04-13');
  });

  it('leaves it null when no reading saw it Blocked, and for anything not Blocked', () => {
    expect(migrate(v32('Blocked', 'In Progress'))!.items[0].blockedSinceISO).toBeNull();
    expect(migrate(v32('In Progress', 'Blocked'))!.items[0].blockedSinceISO).toBeNull();
    expect(migrate(v32('Blocked', null))!.version).toBe(SCHEMA_VERSION);
  });
});

describe('migrate v34 → v35 (team sync drops WorkStream.build)', () => {
  // A stream's `build` meant "carried in from a prior build" — the release-scoped
  // idea team sync replaces with targetBuild. It goes from the teams' plans AND from
  // the releases still parked for the seed choice, which become plans later.
  const withBuild = (build: string) => ({ ...aStream({ id: 'ws1', name: 'API' }), build });
  const v34 = (): PersistedState => {
    const st = aState({ releases: [aRelease({ workStreams: [withBuild('264') as never] })] });
    return { ...st, version: 34 } as unknown as PersistedState;
  };

  it("drops build from each team's streams and keeps targetBuild", () => {
    const next = runMigrate(v34())!;
    expect(next.version).toBe(SCHEMA_VERSION);
    const ws = next.teams[0].workStreams[0];
    expect(removed(ws, 'build')).toBeUndefined();
    expect(ws.targetBuild).toBeNull();
    expect(ws.name).toBe('API');
  });

  it('drops build from the streams of releases parked for the seed choice', () => {
    const parked = { ...v34(), teams: [], awaitingSeed: { teams: [], releases: [aRelease({ workStreams: [withBuild('Orion 1.5') as never] })], items: [] } };
    const next = runMigrate(parked as unknown as PersistedState)!;
    expect(removed(next.awaitingSeed!.releases[0].workStreams[0], 'build')).toBeUndefined();
  });

  it('leaves a current-version store untouched, and refuses a newer one', () => {
    const current = aState({});
    expect(runMigrate(current as unknown as PersistedState)).toBe(current);
    expect(runMigrate({ ...current, version: SCHEMA_VERSION + 1 } as unknown as PersistedState)).toBeNull();
  });
});

describe('migrate v35 → v36 (no plan-wide code freeze)', () => {
  // The team's transitional freeze moves onto the streams that were reading it — no
  // override and no dated target — as their own override, so no deadline moves.
  const v35 = (codeFreezeISO: string | null): PersistedState => {
    const st = aState({});
    const team = {
      ...st.teams[0],
      codeFreezeISO,
      workStreams: [
        aStream({ id: 'none', name: 'No target' }),
        aStream({ id: 'dated', name: 'Dated', targetBuild: '9.1' }),
        aStream({ id: 'undated', name: 'Undated', targetBuild: '9.2' }),
        aStream({ id: 'unknown', name: 'Unknown', targetBuild: '8.0' }),
        aStream({ id: 'own', name: 'Own', codeFreezeISO: '2026-04-20' }),
      ],
    };
    return {
      ...st,
      version: 35,
      teams: [team],
      builds: [
        { externalId: null, label: '9.1', freezeISO: '2026-05-08', retired: false },
        { externalId: null, label: '9.2', freezeISO: null, retired: false },
      ],
    } as unknown as PersistedState;
  };

  it('stamps the freeze onto streams with no dated target and no override, and drops it from the team', () => {
    const next = runMigrate(v35('2026-05-01'))!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.teams[0]).not.toHaveProperty('codeFreezeISO');
    const freezeOf = Object.fromEntries(next.teams[0].workStreams.map((ws) => [ws.id, ws.codeFreezeISO]));
    expect(freezeOf).toEqual({ none: '2026-05-01', dated: undefined, undated: '2026-05-01', unknown: '2026-05-01', own: '2026-04-20' });
  });

  it('stamps nothing when the team had no freeze of its own (it defaulted to the calendar end)', () => {
    const next = runMigrate(v35(null))!;
    expect(next.teams[0].workStreams.filter((ws) => ws.codeFreezeISO != null).map((ws) => ws.id)).toEqual(['own']);
  });
});

describe('migrate v36 → v37 (event spans and importance)', () => {
  // Every stored event was one day: it becomes a one-day span at normal importance,
  // so it shows exactly where it did.
  it('turns each dated event into a one-day span at normal importance', () => {
    const st = aState({});
    const v36 = {
      ...st,
      version: 36,
      teams: [{ ...st.teams[0], events: [{ id: 'ev1', label: 'GA', dateISO: '2026-05-01', externalId: 'X-1' }] }],
    } as unknown as PersistedState;
    const next = runMigrate(v36)!;
    expect(next.version).toBe(SCHEMA_VERSION);
    expect(next.teams[0].events).toEqual([
      { id: 'ev1', label: 'GA', startISO: '2026-05-01', endISO: '2026-05-01', importance: 'normal', externalId: 'X-1' },
    ]);
  });
});
