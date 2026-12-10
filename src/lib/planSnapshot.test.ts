import { selPlans } from '../store/selectors';
import { describe, expect, it } from 'vitest';
import { aConnectorPlan, aMember, aSprint, aStream, aTeam, anEvent, anItem } from '../test/factories';
import type { Plan, Team, WorkItem } from '../types';
import {
  SNAPSHOT_PARAM,
  SNAPSHOT_VERSION,
  buildSnapshot,
  buildSnapshotUrl,
  decodeSnapshot,
  encodeSnapshot,
} from './planSnapshot';
import { MAX_URL_LENGTH } from './urlCodec';
import { buildSprintReading } from './sprintReadings';
import { seed } from './seed';
import { stampSprints } from '../store/migrate';

const NOW = '2026-04-20'; // inside Sprint 1

const release = (overrides: Partial<Plan> = {}): Plan =>
  aConnectorPlan({
    id: 'rel_atlas',
    name: 'Atlas 4.0',
    externalId: null,
    workStreams: [
      aStream({ id: 'ws_pay', name: 'Payments', externalId: 'EPIC-1', engineersRequired: 2 }),
      aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2' }),
    ],
    events: [anEvent({ id: 'ev1', label: 'GA', startISO: '2026-04-24', endISO: '2026-04-24' })],
    sprints: [
      aSprint({ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 2 }),
      aSprint({ id: 'sp2', name: 'Sprint 2', startISO: '2026-04-27', endISO: '2026-05-10' }),
    ],
    ...overrides,
  });

const team = (overrides: Partial<Team> = {}): Team =>
  aTeam({
    id: 'team_atlas',
    name: 'Atlas Team',
    members: [aMember({ id: 'm1', name: 'Ada' }), aMember({ id: 'm2', name: 'Pete' })],
    ...overrides,
  });

// Subject and description carry deliberately identifiable text: several tests
// assert the snapshot does NOT leak work-item detail.
const item = (overrides: Partial<WorkItem> = {}): WorkItem =>
  anItem({
    teamId: 'rel_atlas',
    workStreamId: 'ws_pay',
    key: 'ATL-100',
    subject: 'Secret subject line',
    description: 'Confidential description body',
    status: 'In Progress',
    points: 5,
    ...overrides,
  });

describe('buildSnapshot', () => {
  it('summarizes release meta, sprints, and streams', () => {
    const items = [
      item({ workStreamId: 'ws_pay', sprintId: 'sp1', status: 'Complete', points: 3 }),
      item({ workStreamId: 'ws_pay', sprintId: 'sp2', status: 'In Progress', points: 5 }),
      item({ workStreamId: 'ws_auth', sprintId: 'sp1', status: 'Blocked', points: 2 }),
    ];
    const snap = buildSnapshot(release(), team(), items, { now: NOW, connectorLabel: 'Acme' });

    expect(snap.v).toBe(SNAPSHOT_VERSION);
    expect(snap.summaryId).toBe('rel_atlas');
    expect(snap.name).toBe('Atlas 4.0');
    expect(snap.teamName).toBe('Atlas Team');
    expect(snap.connectorLabel).toBe('Acme');
    expect(snap.sprints).toHaveLength(2);
    expect(snap.sprints[0].isActive).toBe(true); // NOW is inside Sprint 1
    expect(snap.sprints[1].isActive).toBe(false);
    // Sprint 1 has days off → effective capacity below 100; Sprint 2 has none → 100.
    expect(snap.sprints[0].capacityPct).toBeLessThan(100);
    expect(snap.sprints[1].capacityPct).toBe(100);
    // Streams are alphabetical: Auth before Payments.
    expect(snap.streams.map((s) => s.name)).toEqual(['Auth', 'Payments']);
    expect(snap.overall.totalItems).toBe(3);
    expect(snap.overall.totalPts).toBe(10);
    expect(snap.overall.donePts).toBe(3);
  });

  it('carries each stream\'s connector deep link (externalUrl)', () => {
    const rel = release({
      workStreams: [
        aStream({ id: 'ws_pay', name: 'Payments', externalId: 'EPIC-1', engineersRequired: 2, externalUrl: 'https://acme.example/epic/1' }),
        aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2' }),
      ],
    });
    const snap = buildSnapshot(rel, team(), [item()], { now: NOW });
    expect(snap.streams.find((s) => s.name === 'Payments')!.externalUrl).toBe('https://acme.example/epic/1');
    expect(snap.streams.find((s) => s.name === 'Auth')!.externalUrl).toBeNull();
  });

  it('carries per-status counts, never item identity fields', () => {
    const items = [
      item({ status: 'Complete', subject: 'LEAKY SUBJECT', key: 'LEAK-1', description: 'LEAKY DESC' }),
      item({ status: 'Blocked' }),
    ];
    const snap = buildSnapshot(release(), team(), items, { now: NOW });
    const pay = snap.streams.find((s) => s.name === 'Payments')!;
    expect(pay.segs).toEqual([
      { k: 'Blocked', v: 1 },
      { k: 'Complete', v: 1 },
    ]);

    // The whole serialized payload must not contain any item subject/key/description.
    const json = JSON.stringify(snap);
    expect(json).not.toContain('LEAKY SUBJECT');
    expect(json).not.toContain('LEAK-1');
    expect(json).not.toContain('LEAKY DESC');
  });

  it('includes an Unassigned bucket only for stream-less, native items', () => {
    const withUnassigned = buildSnapshot(
      release(),
      team(),
      [item({ workStreamId: null, build: null }), item({ workStreamId: null, build: 'other-release' })],
      { now: NOW },
    );
    expect(withUnassigned.streams.map((s) => s.name)).toContain('Unassigned');

    const noUnassigned = buildSnapshot(release(), team(), [item({ workStreamId: 'ws_pay' })], { now: NOW });
    expect(noUnassigned.streams.map((s) => s.name)).not.toContain('Unassigned');
  });

  it('embeds a velocity suggestion computed from recent delivery', () => {
    // NOW (2026-04-20) sits in Sprint 1, so no sprint has fully elapsed → null.
    const early = buildSnapshot(release(), team(), [item()], { now: NOW });
    expect(early.velocity.suggestion).toBeNull();

    // A date past both sprints makes them elapsed, so a suggestion is produced.
    const late = buildSnapshot(
      release(),
      team({ velocity: 40 }),
      [item({ sprintId: 'sp1', status: 'Complete', points: 8 })],
      { now: '2026-05-20' },
    );
    expect(late.velocity.suggestion).not.toBeNull();
    expect(late.velocity.suggestion!.currentVelocity).toBe(40);
  });

  it('counts completed vs. total work items per stream', () => {
    const snap = buildSnapshot(
      release(),
      team(),
      [
        item({ workStreamId: 'ws_pay', status: 'Complete' }),
        item({ workStreamId: 'ws_pay', status: 'In Progress' }),
        item({ workStreamId: 'ws_pay', status: 'Blocked' }),
      ],
      { now: NOW },
    );
    const pay = snap.streams.find((s) => s.name === 'Payments')!;
    expect(pay.itemCount).toBe(3);
    expect(pay.doneItems).toBe(1); // 2 open
  });

  it('reports release capacity and strips the per-stream overbook restatement', () => {
    // Two streams each want 2 engineers (total 4) with work left, but the team has
    // only 2 contributing → over-allocated, effective staffing scaled to 50%.
    const overRel = release({
      workStreams: [
        aStream({ id: 'ws_pay', name: 'Payments', engineersRequired: 2 }),
        aStream({ id: 'ws_auth', name: 'Auth', engineersRequired: 2 }),
      ],
    });
    const snap = buildSnapshot(
      overRel,
      team(),
      [item({ workStreamId: 'ws_pay', points: 20 }), item({ workStreamId: 'ws_auth', points: 20 })],
      { now: NOW },
    );
    expect(snap.capacity.overAllocated).toBe(true);
    expect(snap.capacity.totalRequired).toBe(4);
    expect(snap.capacity.contributingCount).toBe(2);
    expect(snap.capacity.over).toBe(2);
    expect(snap.capacity.scale).toBeCloseTo(0.5);
    expect(snap.capacity.activeStreams).toHaveLength(2);
    expect(snap.capacity.activeStreams[0].effectiveEngineers).toBeCloseTo(1);
    // Each capacity row carries the same forecast verdict as its status card.
    for (const a of snap.capacity.activeStreams) {
      const card = snap.streams.find((s) => s.name === a.name)!;
      expect(a.verdict).toBe(card.forecast.verdict);
    }

    // The redundant "· team overbooked (…)" clause is gone from each stream's why-line.
    for (const s of snap.streams) {
      expect(s.forecast.summary).not.toMatch(/team overbooked/);
    }
  });

  it('respects visibleStreamIds — the active stream facets — like the TSV export', () => {
    const items = [
      item({ workStreamId: 'ws_pay', status: 'Complete', points: 5 }),
      item({ workStreamId: 'ws_auth', status: 'In Progress', points: 8 }),
      item({ workStreamId: null, build: null, points: 2 }), // unassigned, never filtered
    ];
    // Only the Payments stream is visible (e.g. build facet hides Auth).
    const snap = buildSnapshot(release(), team(), items, { now: NOW, visibleStreamIds: new Set(['ws_pay']) });

    const streamNames = snap.streams.map((s) => s.name);
    expect(streamNames).toContain('Payments');
    expect(streamNames).not.toContain('Auth'); // hidden stream dropped
    expect(streamNames).toContain('Unassigned'); // bucket survives the filter

    // Overall completion is scoped to visible streams (+ unassigned): 5 done of 7 pts,
    // the Auth stream's 8 points are excluded.
    expect(snap.overall.totalPts).toBe(7);
    expect(snap.overall.donePts).toBe(5);
  });

  it('leaves a muted stream out of the sprint table, not just the stream sections', () => {
    // The sprint table is release-wide, so a SCOPED-out stream's points stay in it —
    // it reports the sprint the team ran, not the share. Muted points are different:
    // they are not this team's work at all, so a "planned" figure carrying them
    // describes a sprint nobody worked. This is the same rule (and the same
    // fixture shape) as exportPlan's 'leaves a muted stream out of both its own
    // section and the release-wide Planned row' — the two exports must agree.
    const r = release();
    r.workStreams[1] = aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2', muted: true });
    const items = [
      item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 3 }),
      item({ workStreamId: 'ws_auth', sprintId: 'sp1', points: 90 }),
    ];
    // What the app hands in: the scope helper has already dropped the muted stream.
    const snap = buildSnapshot(r, team(), items, { now: NOW, visibleStreamIds: new Set(['ws_pay']) });

    expect(snap.sprints[0].planned).toBe(3);
    expect(snap.sprints[0].itemCount).toBe(1);
    expect(snap.overall.totalPts).toBe(3);
    expect(snap.streams.map((s) => s.name)).not.toContain('Auth');
  });

  it('drops muted points from the sprint table even when no scope is passed', () => {
    // The rows ignore visibleStreamIds by design, so they cannot lean on the scope
    // helper having subtracted muted for them.
    const r = release();
    r.workStreams[1] = aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2', muted: true });
    const items = [
      item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 3 }),
      item({ workStreamId: 'ws_auth', sprintId: 'sp1', points: 90 }),
    ];
    const snap = buildSnapshot(r, team(), items, { now: NOW });

    expect(snap.sprints[0].planned).toBe(3);
    expect(snap.overall.totalPts).toBe(3);
  });

  it('keeps a scoped-out (unmuted) stream in the sprint table', () => {
    // The counterpart to the muted case: scoping is about what is SHOWN, so the
    // sprint the team ran is reported in full. Regression guard — "fix" this by
    // scoping the sprint rows and the capacity verdicts silently understate load.
    const items = [
      item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 3 }),
      item({ workStreamId: 'ws_auth', sprintId: 'sp1', points: 90 }),
    ];
    const snap = buildSnapshot(release(), team(), items, { now: NOW, visibleStreamIds: new Set(['ws_pay']) });

    expect(snap.sprints[0].planned).toBe(93);
  });

  it('lists the contributing team members, excluding non-contributors', () => {
    const t = team({
      members: [
        { id: 'm1', name: 'Ada', externalId: null, nonContributing: false },
        { id: 'm2', name: 'Pete', externalId: null, nonContributing: false },
        { id: 'm3', name: 'Morgan (EM)', externalId: null, nonContributing: true },
      ],
    });
    const snap = buildSnapshot(release(), t, [item()], { now: NOW });
    expect(snap.contributingMembers).toEqual(['Ada', 'Pete']);
  });

  it('works for a local (non-connector) release', () => {
    const snap = buildSnapshot(release({ connector: null }), team(), [item()], { now: NOW });
    expect(snap.connectorLabel).toBeNull();
    expect(snap.streams.length).toBeGreaterThan(0);
  });

  describe('wholeRelease block', () => {
    it('counts a completed stream, where the capacity block drops it', () => {
      const items = [
        item({ workStreamId: 'ws_pay', sprintId: 'sp1', status: 'Complete', points: 5 }),
        item({ workStreamId: 'ws_auth', sprintId: 'sp1', points: 8 }),
      ];
      const snap = buildSnapshot(release(), team(), items, { now: NOW });
      // Payments (2 eng) has no work left, so the forward capacity block excludes it…
      expect(snap.capacity.totalRequired).toBe(0);
      // …but it still ran, so the whole-release reading keeps its reservation.
      expect(snap.wholeRelease!.totalRequired).toBe(2);
    });

    it('carries the ledger and scope figures, unscaled by completion', () => {
      const items = [
        item({ workStreamId: 'ws_pay', sprintId: 'sp1', status: 'Complete', points: 30 }),
        item({ workStreamId: 'ws_auth', sprintId: 'sp2', points: 20 }),
      ];
      const wr = buildSnapshot(release(), team(), items, { now: NOW }).wholeRelease!;
      expect(wr.totalPts).toBe(50);
      expect(wr.donePts).toBe(30);
      expect(wr.sprintCount).toBe(2);
      expect(wr.scopeGap).toBe(wr.totalPts - wr.totalCap);
      expect(wr.overCommitted).toBe(wr.totalPts > wr.totalCap);
    });

    it('emits a per-sprint entry for every sprint, index-aligned with `sprints`', () => {
      const items = [item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 5 })];
      const snap = buildSnapshot(release(), team(), items, { now: NOW });
      expect(snap.wholeRelease!.perSprint).toHaveLength(snap.sprints.length);
      // sp1 carries work, sp2 does not — the alignment the viewer relies on to
      // label each segment without the payload repeating sprint names.
      expect(snap.wholeRelease!.perSprint.map((s) => s.idle)).toEqual([false, true]);
      expect(snap.sprints.map((s) => s.name)).toEqual(['Sprint 1', 'Sprint 2']);
    });

    it('assesses contention over every stream but lists only the shared ones', () => {
      const items = [
        item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 5 }),
        item({ workStreamId: 'ws_auth', sprintId: 'sp1', points: 8 }),
      ];
      const r = release({
        workStreams: [
          aStream({ id: 'ws_pay', name: 'Payments', externalId: 'EPIC-1', engineersRequired: 2 }),
          aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2', engineersRequired: 3 }),
        ],
      });
      const wr = buildSnapshot(r, team(), items, { now: NOW, visibleStreamIds: new Set(['ws_pay']) }).wholeRelease!;
      // The headline counts both streams — a scoped share must not understate what
      // the whole team was committed to.
      expect(wr.totalRequired).toBe(5);
      // But only the shared stream is listed…
      expect(wr.streams.map((s) => s.name)).toEqual(['Payments']);
      // …so this is what reconciles the headline against its own rows.
      expect(wr.outOfScopeRequired).toBe(3);
    });

    it('reports no out-of-scope reservation on an unscoped share', () => {
      const items = [item({ workStreamId: 'ws_pay', sprintId: 'sp1', points: 5 })];
      expect(buildSnapshot(release(), team(), items, { now: NOW }).wholeRelease!.outOfScopeRequired).toBe(0);
    });
  });

  it('emits burn props only for streams with engineers and estimated work', () => {
    const snap = buildSnapshot(
      release(),
      team(),
      [item({ workStreamId: 'ws_pay', points: 8 }), item({ workStreamId: 'ws_auth', points: 3 })],
      { now: NOW },
    );
    expect(snap.streams.find((s) => s.name === 'Payments')!.burn).not.toBeNull(); // engineersRequired: 2
    expect(snap.streams.find((s) => s.name === 'Auth')!.burn).toBeNull(); // engineersRequired: null
  });
});

describe('backward compatibility', () => {
  it('decodes a payload with no wholeRelease block, as pre-v6 links have', async () => {
    const built = buildSnapshot(release(), team(), [item({ sprintId: 'sp1' })], { now: NOW });
    // Exactly what a link shared before v6 carries: everything else, minus the block.
    const { wholeRelease: _omitted, ...legacy } = built;
    const decoded = await decodeSnapshot(await encodeSnapshot({ ...legacy, v: 5 }));
    expect(decoded).not.toBeNull();
    expect(decoded!.wholeRelease).toBeUndefined();
    // The rest of the payload is unaffected, so the viewer renders every other section.
    expect(decoded!.capacity).toBeDefined();
    expect(decoded!.streams.length).toBeGreaterThan(0);
  });
});

describe('encode/decode round-trip', () => {
  it('preserves a payload through encode → decode', async () => {
    const snap = buildSnapshot(release(), team(), [item()], { now: NOW });
    const decoded = await decodeSnapshot(await encodeSnapshot(snap));
    expect(decoded).toEqual(snap);
  });

  it('returns null for malformed input', async () => {
    // Valid base64url but not a deflate stream, then invalid base64url, then empty.
    await expect(decodeSnapshot('bm90LWEtcmVhbC1wYXlsb2Fk')).resolves.toBeNull();
    await expect(decodeSnapshot('not-a-real-payload!!!')).resolves.toBeNull();
    await expect(decodeSnapshot('')).resolves.toBeNull();
  });

  it('rejects a decoded object missing required fields (version/shape guard)', async () => {
    const bad = await encodeSnapshot({ v: 99 } as never);
    await expect(decodeSnapshot(bad)).resolves.toBeNull();
  });
});

describe('buildSnapshotUrl', () => {
  it('builds a hash-carried summary URL against the given base', async () => {
    const res = await buildSnapshotUrl(release(), team(), [item()], 'https://user.github.io/release-tracker/', {
      now: NOW, keepEnded: 2,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.url.startsWith(`https://user.github.io/release-tracker/summary.html#${SNAPSHOT_PARAM}=`)).toBe(true);
      // Round-trips back out of the hash.
      const encoded = res.url.split(`#${SNAPSHOT_PARAM}=`)[1];
      expect((await decodeSnapshot(encoded))!.summaryId).toBe('rel_atlas');
    }
  });

  it('reports too-long instead of producing a truncatable link', async () => {
    const many = Array.from({ length: 4000 }, (_, i) => item({ id: `x${i}`, key: `K-${i}` }));
    const res = await buildSnapshotUrl(release(), team(), many, 'https://x.example', { now: NOW, keepEnded: 2 });
    // Aggregates stay small, so confirm the guard fires when it should by asserting
    // the length branch explicitly against a tiny cap via a hand-built long base.
    if (!res.ok) {
      expect(res.reason).toBe('too-long');
      expect(res.length).toBeGreaterThan(MAX_URL_LENGTH);
      // The raw encoded value is still returned so the too-long path can copy it for
      // the viewer's manual paste loader; it must decode back to the same release.
      expect((await decodeSnapshot(res.encoded))?.summaryId).toBe('rel_atlas');
    } else {
      // Aggregation keeps this well under the cap — that's the point.
      expect(res.url.length).toBeLessThan(MAX_URL_LENGTH);
    }
  });

  it('returns the encoded value on too-long (for the manual paste loader)', async () => {
    // Force the length branch deterministically with an oversized base.
    const longBase = `https://x.example/${'p'.repeat(MAX_URL_LENGTH)}`;
    const res = await buildSnapshotUrl(release(), team(), [item()], longBase, { now: NOW, keepEnded: 2 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('too-long');
      expect((await decodeSnapshot(res.encoded))?.summaryId).toBe('rel_atlas');
    }
  });
});

// The timeline's payload (v7). Spans ride as sprint INDICES so the URL carries two
// small numbers per stream instead of duplicating dates the payload already holds.
describe('buildSnapshot — timeline segments', () => {
  // The two-sprint default can't express a gap, so the gap cases get their own.
  const fourSprints = (): Plan =>
    release({
      sprints: [
        aSprint({ id: 'sp1', name: 'S1', startISO: '2026-04-13', endISO: '2026-04-26' }),
        aSprint({ id: 'sp2', name: 'S2', startISO: '2026-04-27', endISO: '2026-05-10' }),
        aSprint({ id: 'sp3', name: 'S3', startISO: '2026-05-11', endISO: '2026-05-24' }),
        aSprint({ id: 'sp4', name: 'S4', startISO: '2026-05-25', endISO: '2026-06-07' }),
      ],
    });

  it('merges adjacent sprints into one segment', () => {
    const snap = buildSnapshot(
      release(),
      team(),
      [
        anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp1', points: 3 }),
        anItem({ id: 'i2', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp2', points: 5 }),
        anItem({ id: 'i3', teamId: 'rel_atlas', workStreamId: 'ws_auth', sprintId: 'sp2', points: 2 }),
      ],
      { now: NOW },
    );
    expect(snap.streams.find((s) => s.name === 'Payments')!.segments).toEqual([[0, 1, 8, 0]]);
    expect(snap.streams.find((s) => s.name === 'Auth')!.segments).toEqual([[1, 1, 2, 0]]);
  });

  // The reported bug, at the payload level: a single late ticket must not stretch
  // one bar across the whole release.
  it('emits a separate segment either side of a gap', () => {
    const snap = buildSnapshot(
      fourSprints(),
      team(),
      [
        anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp1', points: 5 }),
        anItem({ id: 'i2', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp4', points: 1 }),
      ],
      { now: NOW },
    );
    expect(snap.streams.find((s) => s.name === 'Payments')!.segments).toEqual([
      [0, 0, 5, 0],
      [3, 3, 1, 0],
    ]);
  });

  it('carries each segment\'s completed points, so runs fill independently', () => {
    const snap = buildSnapshot(
      fourSprints(),
      team(),
      [
        anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp1', points: 4, status: 'Complete' }),
        anItem({ id: 'i2', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp4', points: 6 }),
      ],
      { now: NOW },
    );
    // First run done, later run untouched — averaging them would show neither.
    expect(snap.streams.find((s) => s.name === 'Payments')!.segments).toEqual([
      [0, 0, 4, 4],
      [3, 3, 6, 0],
    ]);
  });

  it('carries a segment for a stream whose items are all unestimated', () => {
    // The reason `segments` exists rather than being read off `series`: series is
    // POINTS per sprint, so this stream's would be all zeroes and its bar would vanish.
    const snap = buildSnapshot(
      release(),
      team(),
      [anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp2', points: null })],
      { now: NOW },
    );
    const pay = snap.streams.find((s) => s.name === 'Payments')!;
    expect(pay.series.every((n) => n === 0)).toBe(true);
    expect(pay.segments).toEqual([[1, 1, 0, 0]]);
  });

  it('gives a stream with no sprinted work no segments, not a zero-width bar', () => {
    const snap = buildSnapshot(
      release(),
      team(),
      [anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: null, points: 3 })],
      { now: NOW },
    );
    expect(snap.streams.find((s) => s.name === 'Payments')!.segments).toEqual([]);
  });

  it('carries each stream\'s effective freeze, honouring a per-stream override', () => {
    const r = release();
    r.workStreams[1] = aStream({ id: 'ws_auth', name: 'Auth', externalId: 'EPIC-2', codeFreezeISO: '2026-04-20' });
    const snap = buildSnapshot(r, team(), [], { now: NOW });
    expect(snap.streams.find((s) => s.name === 'Payments')!.freezeISO).toBe(r.sprints.at(-1)!.endISO);
    expect(snap.streams.find((s) => s.name === 'Auth')!.freezeISO).toBe('2026-04-20');
  });

  it('marks the unassigned bucket so the timeline can skip it — it is not a work stream', () => {
    const snap = buildSnapshot(
      release(),
      team(),
      [anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: null, build: null, sprintId: 'sp1', points: 3 })],
      { now: NOW },
    );
    expect(snap.streams.find((s) => s.name === 'Unassigned')!.unassigned).toBe(true);
    // The flag costs nothing on real streams: absent, so it never reaches the URL.
    expect(snap.streams.find((s) => s.name === 'Payments')!.unassigned).toBeUndefined();
  });

  it('survives an encode/decode round-trip at the current version', async () => {
    const snap = buildSnapshot(
      fourSprints(),
      team(),
      [
        anItem({ id: 'i1', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp1', points: 3 }),
        anItem({ id: 'i2', teamId: 'rel_atlas', workStreamId: 'ws_pay', sprintId: 'sp4', points: 3 }),
      ],
      { now: NOW },
    );
    expect(snap.v).toBe(SNAPSHOT_VERSION);
    const decoded = await decodeSnapshot(await encodeSnapshot(snap));
    expect(decoded!.streams.find((s) => s.name === 'Payments')!.segments).toEqual([
      [0, 0, 3, 0],
      [3, 3, 3, 0],
    ]);
  });
});

describe('history (v10)', () => {
  const LATER = '2026-05-05'; // sp1 ended, sp2 underway

  /** Readings for `sprintId`, taken as the stamp would (opening on its first day,
   *  closing on its last), from the given item sets. */
  const observe = (r: Plan, sprintId: string, open: WorkItem[], close: WorkItem[]): Plan => ({
    ...r,
    sprints: r.sprints.map((sp) =>
      sp.id !== sprintId
        ? sp
        : {
            ...sp,
            opening: buildSprintReading(r, team(), sp, open, sp.startISO),
            closing: buildSprintReading(r, team(), sp, close, sp.endISO),
          },
    ),
  });
  const pay = item({ id: 'a', key: 'ATL-100', sprintId: 'sp1', points: 5, status: 'Not Started' });
  const auth = item({ id: 'b', key: 'ATL-200', workStreamId: 'ws_auth', sprintId: 'sp1', points: 3, status: 'Not Started' });
  const observed = () => observe(release(), 'sp1', [pay, auth], [{ ...pay, status: 'Complete' }, auth]);

  it('carries no history block when no sprint was observed', () => {
    expect(buildSnapshot(release(), team(), [pay], { now: LATER }).history).toBeUndefined();
  });

  it('carries each sprint review as a tuple, index-aligned with sprints; null where unobserved', () => {
    const h = buildSnapshot(observed(), team(), [{ ...pay, status: 'Complete' }, auth], { now: LATER }).history!;
    // [committed, committedCompleted, added, removed, completed, unfinished, incomplete]
    expect(h.reviews).toEqual([[8, 5, 0, 0, 5, 3, 0], null]);
    expect(h.carryOver).toEqual({ items: 1, pts: 3, chronic: 0 });
    expect(h.scope.since).toBe('Since Sprint 1 opened');
  });

  it('still carries no item key or subject anywhere — the record is counts and points', () => {
    const snap = buildSnapshot(observed(), team(), [{ ...pay, status: 'Complete' }, auth], { now: LATER });
    const json = JSON.stringify(snap);
    expect(json).not.toContain('ATL-100');
    expect(json).not.toContain('ATL-200');
    expect(json).not.toContain('Secret subject line');
  });

  it('narrows scope and carry-over to the shared streams; reviews stay whole-team', () => {
    const r = observed();
    const snap = buildSnapshot(r, team(), [{ ...pay, status: 'Complete' }, auth], { now: LATER, visibleStreamIds: new Set(['ws_pay']) });
    expect(snap.history!.carryOver.items).toBe(0); // the unfinished item is Auth's
    expect(snap.history!.reviews[0]![0]).toBe(8); // the sprint still committed both
  });

  it('never names a stream the sharer left out', () => {
    // Auth declares complete, then grows: growth that a Payments-only share must not name.
    const complete = { ...release(), workStreams: release().workStreams.map((ws) => (ws.id === 'ws_auth' ? { ...ws, planningState: 'complete' as const } : ws)) };
    const r = observe(complete, 'sp1', [pay, auth], [pay, auth, item({ id: 'c', workStreamId: 'ws_auth', sprintId: null, points: 8 })]);
    const all = buildSnapshot(r, team(), [pay, auth], { now: LATER }).history!.scope.growth;
    const scoped = buildSnapshot(r, team(), [pay, auth], { now: LATER, visibleStreamIds: new Set(['ws_pay']) }).history!.scope.growth;
    expect(all).toContain('Auth');
    expect(scoped).not.toContain('Auth');
  });

  it('marks recorded sprints in the allocation strip — opt-in, so older links still read as plan readings', () => {
    const wr = buildSnapshot(observed(), team(), [pay, auth], { now: LATER }).wholeRelease!;
    expect(wr.perSprint[0]).toMatchObject({ recorded: true, contributing: 2 });
    expect(wr.perSprint[1].recorded).toBeUndefined();
    expect('contributing' in wr.perSprint[1]).toBe(false);
  });

  it('adds the recorded burn line only to streams with a record', () => {
    const snap = buildSnapshot(observed(), team(), [{ ...pay, status: 'Complete' }, auth], { now: LATER });
    const payments = snap.streams.find((s) => s.name === 'Payments')!;
    expect(payments.burn!.actual).toEqual([
      [expect.any(Number), 5, 5, 0],
      [expect.any(Number), 0, 5, 0],
    ]);
    const bare = buildSnapshot(release(), team(), [pay], { now: LATER }).streams.find((s) => s.name === 'Payments')!;
    expect(bare.burn && 'actual' in bare.burn).toBe(false);
  });

  it('builds when sprints carry no reading fields at all', () => {
    // Regression: this exact shape threw inside scopeChange, and the summary menu
    // swallowed the error — the copy silently wrote nothing.
    const r = observed();
    const bare = { ...r, sprints: r.sprints.map((sp) => (sp.id === 'sp1' ? sp : (({ opening: _o, closing: _c, ...rest }) => rest)(sp) as typeof sp)) };
    const snap = buildSnapshot(bare, team(), [pay, auth], { now: LATER });
    expect(snap.history!.reviews).toEqual([expect.any(Array), null]);
  });

  it('keeps the seeded demo well inside the URL budget with its history', async () => {
    // History must not push a plan anywhere near the cap. The budget was half the cap
    // when the demos were ordinary plans; the one demo now carries a stream for every
    // case (twelve, against a typical six), so it is held to three quarters instead —
    // still a quarter of the cap spare.
    const s = stampSprints(seed());
    for (const r of selPlans(s)) {
      const res = await buildSnapshotUrl(r, s.teams.find((t) => t.id === r.id), s.items.filter((i) => i.teamId === r.id), 'https://x.example', { keepEnded: 2 });
      expect(res.ok && res.url.length < (MAX_URL_LENGTH * 3) / 4, `${r.name}: ${res.ok ? res.url.length : 'too long'}`).toBe(true);
    }
  });
});

describe('blocked tally (v11)', () => {
  const NOW_ = '2026-04-20';
  it('counts blocked items by observed age — a tally with no keys', () => {
    const items = [
      item({ id: 'a', key: 'ATL-1', status: 'Blocked', blockedSinceISO: '2026-04-06' }), // 14 days
      item({ id: 'b', key: 'ATL-2', status: 'Blocked', blockedSinceISO: '2026-04-18' }), // 2 days
      item({ id: 'c', key: 'ATL-3', status: 'Blocked', blockedSinceISO: null }), // not yet seen
    ];
    const snap = buildSnapshot(release(), team(), items, { now: NOW_ });
    expect(snap.blocked).toEqual({ items: 3, long: 1, longestDays: 14 });
    expect(JSON.stringify(snap.blocked)).not.toContain('ATL');
  });

  it('is scoped like the headline, and absent when nothing is blocked', () => {
    const items = [item({ workStreamId: 'ws_auth', status: 'Blocked', blockedSinceISO: '2026-04-06' })];
    expect(buildSnapshot(release(), team(), items, { now: NOW_, visibleStreamIds: new Set(['ws_pay']) }).blocked).toBeUndefined();
    expect(buildSnapshot(release(), team(), [item()], { now: NOW_ }).blocked).toBeUndefined();
  });
});

describe('the span a summary covers', () => {
  // A long calendar: `n` two-week sprints from 2026-01-05.
  const calendar = (n: number) =>
    Array.from({ length: n }, (_, k) => {
      const start = new Date(Date.UTC(2026, 0, 5 + 14 * k));
      const end = new Date(Date.UTC(2026, 0, 5 + 14 * k + 13));
      return aSprint({ id: `s${k}`, name: `Sprint ${k + 1}`, startISO: start.toISOString().slice(0, 10), endISO: end.toISOString().slice(0, 10) });
    });

  it('covers the work in flight, and leaves out a stream that finished before it', async () => {
    const sprints = calendar(10);
    const plan = release({
      sprints,
      workStreams: [aStream({ id: 'live', name: 'Live', engineersRequired: 1 }), aStream({ id: 'old', name: 'Old' })],
    });
    const items = [
      item({ id: 'a', workStreamId: 'live', sprintId: 's3', status: 'Complete' }),
      item({ id: 'b', workStreamId: 'live', sprintId: 's5' }),
      item({ id: 'c', workStreamId: 'old', sprintId: 's0', status: 'Complete' }),
    ];
    const today = sprints[5].startISO;
    const res = await buildSnapshotUrl(plan, team(), items, 'https://x.example', { now: today, keepEnded: 1 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const p = res.payload;
    expect(p.span).toEqual({ kind: 'work', startISO: sprints[3].startISO, endISO: sprints[9].endISO });
    expect(p.sprints.map((s) => s.name)).toEqual(sprints.slice(3).map((s) => s.name));
    expect(p.streams.map((s) => s.name)).toEqual(['Live']);
    // The live stream's totals still count all of its work.
    expect(p.streams[0].totalPts).toBe(10);
  });

  it("falls back to the plan screen's window when the work in flight is too long for a link", async () => {
    // Deflate is good at this payload — a hundred sprints of twenty streams still
    // fits — so it takes sixty streams with names that don't compress, all going
    // since the first sprint, to pass the cap.
    const sprints = calendar(100);
    const noise = (k: number) => Array.from({ length: 6 }, (_, j) => ((k + 1) * 2654435761 * (j + 7)) % 2 ** 31).map((n) => n.toString(36)).join(' ');
    const streams = Array.from({ length: 60 }, (_, k) => aStream({ id: `w${k}`, name: noise(k), engineersRequired: 1 }));
    const items = streams.flatMap((ws, k) =>
      sprints.map((sp, j) => item({ id: `${k}-${j}`, workStreamId: ws.id, sprintId: sp.id, points: (k * 31 + j * 17) % 13, status: j < 98 ? 'Complete' : 'In Progress' })),
    );
    const today = sprints[98].startISO;
    const res = await buildSnapshotUrl(release({ sprints, workStreams: streams }), team(), items, 'https://x.example', { now: today, keepEnded: 2 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.payload.span).toEqual({ kind: 'window', startISO: sprints[96].startISO, endISO: sprints[99].endISO, workStartISO: sprints[0].startISO });
    expect(res.payload.sprints).toHaveLength(4);
  });

  it('keeps a long continuing calendar within the cap', async () => {
    // Two dozen sprints of six streams, all in flight: the span is the whole calendar.
    const sprints = calendar(24);
    const streams = Array.from({ length: 6 }, (_, k) => aStream({ id: `w${k}`, name: `Stream ${k}`, engineersRequired: 1 }));
    const items = streams.flatMap((ws, k) =>
      sprints.map((sp, j) => item({ id: `${k}-${j}`, workStreamId: ws.id, sprintId: sp.id, points: 3, status: j < 20 ? 'Complete' : 'Not Started' })),
    );
    const res = await buildSnapshotUrl(release({ sprints, workStreams: streams }), team(), items, 'https://x.example', { now: sprints[20].startISO, keepEnded: 2 });
    expect(res.ok && res.payload.span?.kind).toBe('work');
    expect(res.ok && res.payload.sprints.length).toBe(24);
  });

  it('reads the retrospective over the span only', () => {
    const sprints = calendar(6);
    const plan = release({ sprints, workStreams: [aStream({ id: 'live', name: 'Live', engineersRequired: 1 })] });
    const items = [
      item({ id: 'early', workStreamId: null, sprintId: 's0', status: 'Complete', points: 40 }),
      item({ id: 'now', workStreamId: 'live', sprintId: 's4', points: 5 }),
    ];
    const p = buildSnapshot(plan, team(), items, { now: sprints[4].startISO, span: { kind: 'work', startIndex: 4, endIndex: 5, streamIds: ['live'] } });
    expect(p.wholeRelease?.totalPts).toBe(5);
    expect(p.wholeRelease?.sprintCount).toBe(2);
  });
});
