import { describe, expect, it } from 'vitest';
import { activeSprint, blockedAge, capPct, CODE_FREEZE_CHIP_ID, deliveredPts, effectiveStreamCodeFreeze, eventsIn, elapsedSprints, freezeGroups, planEndISO, streamCloseOut, upcomingFreezes, freezeSprintX, fullCap, groupItemsByStream, parseFreezeChipId, plannedVel, releaseCapacity, releaseLedger, remainingByFreeze, remainingSprints, reservationBalance, sprintEventChips, sprintVel, statusSegs, streamCapacityCtx, streamContention, streamDeadlines, streamFreezeSource, forwardContention, contentionInWindow, streamForecast, streamHealth, streamRunway, unpointedWarns, velocityAttainment, velocitySuggestion, type ReleaseCapacity, type StreamHealth } from './derive';
import { addDays, buildSprints, todayISO, workdaysInRange } from './dates';
import { buildSprintReading } from './sprintReadings';
import { aPlan, aRoster, aSprint, aStream, aTeamOf, anEvent, anItem } from '../test/factories';
import { assessStreams } from './streamAssessment';
import type { Plan, Sprint, Roster, WorkItem, WorkStream } from '../types';

const team = (members: number, velocity: number): Roster => aTeamOf(members, velocity);

const sprint = (startISO: string, endISO: string): Sprint =>
  aSprint({ id: 'sp', name: 'S', startISO, endISO });

// standard 14-day sprint: Mon Apr 13 → Sun Apr 26, 2026 = 10 business days
const s14 = sprint('2026-04-13', '2026-04-26');

describe('workdaysInRange', () => {
  it('is 10 for a standard 14-day sprint (parity with the old WORKDAYS constant)', () => {
    expect(workdaysInRange('2026-04-13', '2026-04-26')).toBe(10);
  });
  it('counts only Mon–Fri for shorter ranges', () => {
    expect(workdaysInRange('2026-04-13', '2026-04-19')).toBe(5); // one week
  });
  it('scales for longer ranges', () => {
    expect(workdaysInRange('2026-04-13', '2026-05-03')).toBe(15); // three weeks
  });
});

const teamWithNonContrib = (contributing: number, nonContributing: number, velocity: number): Roster =>
  aTeamOf(contributing, velocity, nonContributing);

describe('fullCap', () => {
  it('is members × the sprint workdays (10 for a standard 14-day sprint)', () => {
    expect(fullCap(team(5, 40), s14)).toBe(50);
    expect(fullCap(team(3, 24), s14)).toBe(30);
  });
  it('tracks non-standard sprint lengths', () => {
    expect(fullCap(team(2, 20), sprint('2026-04-13', '2026-04-19'))).toBe(10); // 5 workdays × 2
    expect(fullCap(team(2, 20), sprint('2026-04-13', '2026-05-03'))).toBe(30); // 15 workdays × 2
  });
  it('excludes non-contributing members from capacity', () => {
    // 4 contributing + 2 non-contributing → only 4 count
    expect(fullCap(teamWithNonContrib(4, 2, 40), s14)).toBe(40);
  });
  it('is 0 when all members are non-contributing', () => {
    expect(fullCap(teamWithNonContrib(0, 3, 40), s14)).toBe(0);
  });
  it('is 0 for undefined team', () => {
    expect(fullCap(undefined, s14)).toBe(0);
  });
});

describe('capPct', () => {
  it('is 1 at no days off', () => {
    expect(capPct(team(5, 40), s14, 0)).toBe(1);
  });
  it('scales linearly with days off', () => {
    // full = 50; 10 off → 40/50 = 0.8
    expect(capPct(team(5, 40), s14, 10)).toBeCloseTo(0.8);
  });
  it('clamps at 0, never negative', () => {
    expect(capPct(team(5, 40), s14, 999)).toBe(0);
  });
  it('is 0 when team has no capacity', () => {
    expect(capPct(team(0, 40), s14, 0)).toBe(0);
  });
});

describe('sprintVel', () => {
  it('is velocity at full capacity', () => {
    expect(sprintVel(team(5, 40), s14, 0)).toBe(40);
  });
  it('rounds velocity × capacity%', () => {
    // 40 × 0.8 = 32
    expect(sprintVel(team(5, 40), s14, 10)).toBe(32);
    // full = 50; 5 off → 45/50 = 0.9; 40 × 0.9 = 36
    expect(sprintVel(team(5, 40), s14, 5)).toBe(36);
  });
  it('rounds to nearest integer', () => {
    // full = 30; 5 off → 25/30 = 0.8333; 24 × 0.8333 = 20 (19.999→20)
    expect(sprintVel(team(3, 24), s14, 5)).toBe(20);
  });
  it('is 0 for undefined team', () => {
    expect(sprintVel(undefined, s14, 0)).toBe(0);
  });
});

describe('eventsIn', () => {
  const release = (): Plan => ({
    ...aRoster({ id: 'r', name: 'R' }),
    workStreams: [],
    events: [
      anEvent({ id: 'e3', label: 'C', startISO: '2026-04-25', endISO: '2026-04-25' }),
      anEvent({ id: 'e1', label: 'A', startISO: '2026-04-13', endISO: '2026-04-13' }),
      anEvent({ id: 'e2', label: 'B', startISO: '2026-04-20', endISO: '2026-04-20' }),
      anEvent({ id: 'e4', label: 'D', startISO: '2026-05-01', endISO: '2026-05-01' }), // outside sprint 1
    ],
    sprints: buildSprints('2026-04-13', {}),
    externalId: null,
    connector: null,
    sync: null,
    sprintLengthDays: 14,
  });

  it('returns events inside the sprint range, sorted ascending', () => {
    const r = release();
    const sp1 = r.sprints[0]; // Apr 13 – Apr 26
    const got = eventsIn(r, sp1);
    expect(got.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
  });

  it('includes events on the boundary dates', () => {
    const r = release();
    const sp1 = r.sprints[0];
    expect(eventsIn(r, sp1).some((e) => e.startISO === sp1.startISO)).toBe(true);
  });

  it('places a span on every sprint it overlaps, and on none it misses', () => {
    const r = release();
    const [sp1, sp2] = r.sprints; // Apr 13–26, Apr 27–May 10
    r.events = [
      anEvent({ id: 'across', startISO: '2026-04-24', endISO: '2026-04-28' }),
      anEvent({ id: 'inside', startISO: '2026-04-14', endISO: '2026-04-16' }),
      anEvent({ id: 'before', startISO: '2026-04-01', endISO: '2026-04-12' }),
      anEvent({ id: 'edge', startISO: '2026-04-10', endISO: '2026-04-13' }),
    ];
    expect(eventsIn(r, sp1).map((e) => e.id)).toEqual(['edge', 'inside', 'across']);
    expect(eventsIn(r, sp2).map((e) => e.id)).toEqual(['across']);
  });
});

describe('sprintEventChips', () => {
  // Sprint 1 = Apr 13–26, Sprint 2 = Apr 27–May 10 (aPlan's default pair).
  const withStreams = (streams: WorkStream[], buildDeadlines: Plan['buildDeadlines'] = undefined): Plan =>
    aPlan({ workStreams: streams, buildDeadlines, events: [anEvent({ id: 'ev1', label: 'Design review', startISO: '2026-04-20', endISO: '2026-04-20' })] });
  const at = (build: string, dateISO: string) => ({ dateISO, build, missed: null });

  it('chips each build a stream tracks once, in the sprint its freeze falls in', () => {
    const r = withStreams([aStream({ id: 'a', targetBuild: '9.1' }), aStream({ id: 'b', targetBuild: '9.1' })], { a: at('9.1', '2026-04-24'), b: at('9.1', '2026-04-24') });
    const sp1 = sprintEventChips(r, r.sprints[0]);
    expect(sp1.map((c) => c.id)).toEqual(['ev1', 'code-freeze:build:9.1']);
    expect(sp1[1].label).toBe('9.1 freeze');
    expect(sp1[1].critical).toBe(true);
    expect(sprintEventChips(r, r.sprints[1]).map((c) => c.id)).toEqual([]);
  });

  it('has no plan-wide chip: a stream with no deadline of its own plans to the calendar end, which draws nothing', () => {
    const r = withStreams([aStream({ id: 'ws1', codeFreezeISO: null })]);
    expect(r.sprints.flatMap((sp) => sprintEventChips(r, sp)).map((c) => c.id)).toEqual(['ev1']);
  });

  it('adds a chip for each stream with its own override, which wins over its build', () => {
    const r = withStreams(
      [
        aStream({ id: 'ws1', name: 'API', codeFreezeISO: '2026-04-16', targetBuild: '9.1' }),
        aStream({ id: 'ws2', name: 'Webhooks', codeFreezeISO: '2026-05-04' }),
      ],
      { ws1: at('9.1', '2026-04-24') },
    );
    expect(sprintEventChips(r, r.sprints[0]).map((c) => c.id)).toEqual(['code-freeze:ws1', 'ev1']);
    expect(sprintEventChips(r, r.sprints[1]).map((c) => c.id)).toEqual(['code-freeze:ws2']);
  });

  it('draws one chip for overrides sharing a date, leading to the plan\'s freezes', () => {
    const r = withStreams([aStream({ id: 'a', codeFreezeISO: '2026-04-16' }), aStream({ id: 'b', codeFreezeISO: '2026-04-16' })]);
    const [own] = sprintEventChips(r, r.sprints[0]);
    expect(own).toMatchObject({ id: 'code-freeze:own:2026-04-16', label: "2 streams' freeze" });
    expect(parseFreezeChipId(own.id)).toEqual({ kind: 'plan' });
  });

  it('leaves out muted streams, which are not this team\'s work', () => {
    const r = withStreams([aStream({ id: 'ws1', muted: true, codeFreezeISO: '2026-04-16' })]);
    expect(sprintEventChips(r, r.sprints[0]).map((c) => c.id)).toEqual(['ev1']);
  });
});

describe('parseFreezeChipId', () => {
  it('round-trips the ids sprintEventChips emits', () => {
    const r = aPlan({
      workStreams: [aStream({ id: 'ws_7', name: 'API', codeFreezeISO: '2026-04-16' }), aStream({ id: 'ws_8', targetBuild: '9.1' })],
      buildDeadlines: { ws_8: { dateISO: '2026-04-24', build: '9.1', missed: null } },
      events: [anEvent({ id: 'ev1', startISO: '2026-04-20', endISO: '2026-04-20' })],
    });
    const [stream, event, build] = sprintEventChips(r, r.sprints[0]);
    expect(parseFreezeChipId(stream.id)).toEqual({ kind: 'stream', wsId: 'ws_7' });
    expect(parseFreezeChipId(event.id)).toBeNull();
    expect(parseFreezeChipId(build.id)).toEqual({ kind: 'plan' });
    expect(parseFreezeChipId(CODE_FREEZE_CHIP_ID)).toEqual({ kind: 'plan' });
  });
});

describe('freezeGroups / upcomingFreezes', () => {
  const plan = aPlan({
    workStreams: [
      aStream({ id: 'a', name: 'A', targetBuild: '9.1' }),
      aStream({ id: 'b', name: 'B', targetBuild: '9.1' }),
      aStream({ id: 'c', name: 'C', codeFreezeISO: '2026-04-16' }),
      aStream({ id: 'd', name: 'D', targetBuild: '9.2' }),
      aStream({ id: 'e', name: 'E' }),
    ],
    buildDeadlines: {
      a: { dateISO: '2026-04-24', build: '9.1', missed: null },
      b: { dateISO: '2026-04-24', build: '9.1', missed: null },
      d: { dateISO: '2026-05-08', build: '9.2', missed: null },
    },
  });

  it('groups streams by build and overrides by date, earliest first, and skips streams with no deadline', () => {
    expect(freezeGroups(streamDeadlines(plan)).map((g) => [g.build, g.dateISO, g.streams.map((d) => d.id)])).toEqual([
      [null, '2026-04-16', ['c']],
      ['9.1', '2026-04-24', ['a', 'b']],
      ['9.2', '2026-05-08', ['d']],
    ]);
  });

  it('ahead counts only freezes not yet passed, for streams with work left', () => {
    const open = new Set(['a', 'c', 'd']);
    expect(upcomingFreezes(plan, (id) => open.has(id), '2026-04-20').map((g) => [g.build, g.streams.map((d) => d.id)])).toEqual([
      ['9.1', ['a']],
      ['9.2', ['d']],
    ]);
  });
});

describe('streamCloseOut', () => {
  // Sprint 1 = Apr 13–26, Sprint 2 = Apr 27–May 10.
  const plan = (ws: WorkStream, buildDeadlines?: Plan['buildDeadlines']) => aPlan({ workStreams: [ws], buildDeadlines });

  it('waits for its target build to freeze, and closes the day after', () => {
    const ws = aStream({ id: 'w', targetBuild: '9.1' });
    const p = plan(ws, { w: { dateISO: '2026-04-24', build: '9.1', missed: null } });
    expect(streamCloseOut(p, ws, [], '2026-04-24')).toEqual({ closed: false, dateISO: '2026-04-24', by: 'the 9.1 freeze' });
    expect(streamCloseOut(p, ws, [], '2026-04-25').closed).toBe(true);
  });

  it('is closed at once when its target already froze, even if it now tracks the next build', () => {
    const ws = aStream({ id: 'w', targetBuild: '9.0' });
    const p = plan(ws, { w: { dateISO: '2026-05-08', build: '9.1', missed: '9.0' } });
    expect(streamCloseOut(p, ws, [], '2026-04-20')).toEqual({ closed: true, dateISO: null, by: 'the 9.0 freeze' });
  });

  it('follows its own override first', () => {
    const ws = aStream({ id: 'w', targetBuild: '9.1', codeFreezeISO: '2026-05-01' });
    const p = plan(ws, { w: { dateISO: '2026-04-24', build: '9.1', missed: null } });
    expect(streamCloseOut(p, ws, [], '2026-04-28')).toEqual({ closed: false, dateISO: '2026-05-01', by: 'its own freeze' });
  });

  it('with no deadline, closes when the last sprint holding its work ends; with no sprint, at once', () => {
    const ws = aStream({ id: 'w' });
    const p = plan(ws);
    expect(streamCloseOut(p, ws, [{ sprintId: 'sp1' }, { sprintId: 'sp2' }], '2026-05-10').closed).toBe(false);
    expect(streamCloseOut(p, ws, [{ sprintId: 'sp1' }, { sprintId: 'sp2' }], '2026-05-11').closed).toBe(true);
    expect(streamCloseOut(p, ws, [{ sprintId: null }], '2026-04-13').closed).toBe(true);
  });
});

describe('activeSprint', () => {
  // Build a release whose sprints bracket today so tests don't depend on the
  // calendar date they run on. todayISO() and addDays() are pure utilities.
  const makeRelease = (sprints: Sprint[]): Plan =>
    aPlan({ id: 'r', workStreams: [], sprints });

  it('returns the sprint whose window contains today', () => {
    const today = todayISO();
    const active: Sprint = aSprint({ id: 'sp_active', name: 'Active', startISO: addDays(today, -5), endISO: addDays(today, 5) });
    const past: Sprint = aSprint({ id: 'sp_past', name: 'Past', startISO: addDays(today, -20), endISO: addDays(today, -7) });
    const future: Sprint = aSprint({ id: 'sp_future', name: 'Future', startISO: addDays(today, 7), endISO: addDays(today, 20) });
    const r = makeRelease([past, active, future]);
    expect(activeSprint(r)?.id).toBe('sp_active');
  });

  it('returns null when today falls between sprints', () => {
    const today = todayISO();
    const past: Sprint = aSprint({ id: 'sp_past', name: 'Past', startISO: addDays(today, -30), endISO: addDays(today, -16) });
    const future: Sprint = aSprint({ id: 'sp_future', name: 'Future', startISO: addDays(today, 2), endISO: addDays(today, 15) });
    expect(activeSprint(makeRelease([past, future]))).toBeNull();
  });

  it('returns null for a release with no sprints', () => {
    expect(activeSprint(makeRelease([]))).toBeNull();
  });

  it('matches on the boundary start date', () => {
    const today = todayISO();
    const sp: Sprint = aSprint({ id: 'sp1', name: 'S', startISO: today, endISO: addDays(today, 13) });
    expect(activeSprint(makeRelease([sp]))?.id).toBe('sp1');
  });

  it('matches on the boundary end date', () => {
    const today = todayISO();
    const sp: Sprint = aSprint({ id: 'sp1', name: 'S', startISO: addDays(today, -13), endISO: today });
    expect(activeSprint(makeRelease([sp]))?.id).toBe('sp1');
  });
});

describe('statusSegs', () => {
  const item = (status: WorkItem['status']): WorkItem =>
    anItem({ teamId: 'r', workStreamId: 'w', key: 'K', subject: 's', status, points: 1 });

  it('counts per status and drops zeros', () => {
    const items = [item('Complete'), item('Complete'), item('In Progress'), item('Blocked')];
    expect(statusSegs(items)).toEqual([
      { k: 'In Progress', v: 1 },
      { k: 'Blocked', v: 1 },
      { k: 'Complete', v: 2 },
    ]);
  });

  it('produces segments in STATUSES order (Not Started, In Progress, Under Review, Blocked, Complete)', () => {
    const items = [item('Complete'), item('Not Started'), item('In Progress'), item('Under Review')];
    expect(statusSegs(items).map((s) => s.k)).toEqual(['Not Started', 'In Progress', 'Under Review', 'Complete']);
  });

  it('returns empty for no items', () => {
    expect(statusSegs([])).toEqual([]);
  });
});

describe('groupItemsByStream', () => {
  const ws = (id: string, name: string) => ({ id, name });

  const item = (id: string, workStreamId: string | null): WorkItem =>
    anItem({ id, teamId: 'r', workStreamId, sprintId: null, key: `K-${id}`, subject: 'S', points: 1 });

  it('groups items under their stream in the order streams are declared', () => {
    const streams = [ws('ws1', 'Alpha'), ws('ws2', 'Beta'), ws('ws3', 'Gamma')];
    const items = [item('i3', 'ws3'), item('i1', 'ws1'), item('i2', 'ws2')];
    const result = groupItemsByStream(items, streams);
    expect(result.map((g) => g.wsId)).toEqual(['ws1', 'ws2', 'ws3']);
    expect(result[0].items.map((i) => i.id)).toEqual(['i1']);
    expect(result[1].items.map((i) => i.id)).toEqual(['i2']);
    expect(result[2].items.map((i) => i.id)).toEqual(['i3']);
  });

  it('omits streams that have no items in the given set', () => {
    const streams = [ws('ws1', 'Alpha'), ws('ws2', 'Beta'), ws('ws3', 'Gamma')];
    const items = [item('i1', 'ws1'), item('i3', 'ws3')];
    const result = groupItemsByStream(items, streams);
    expect(result.map((g) => g.wsId)).toEqual(['ws1', 'ws3']);
  });

  it('collects items with workStreamId null into a trailing unassigned group', () => {
    const streams = [ws('ws1', 'Alpha')];
    const items = [item('i1', 'ws1'), item('i2', null), item('i3', null)];
    const result = groupItemsByStream(items, streams);
    expect(result).toHaveLength(2);
    expect(result[1]).toEqual({ wsId: null, wsName: null, items: [item('i2', null), item('i3', null)] });
  });

  it('collects items whose workStreamId is not in the stream list into unassigned', () => {
    const streams = [ws('ws1', 'Alpha')];
    const items = [item('i1', 'ws_unknown'), item('i2', 'ws1')];
    const result = groupItemsByStream(items, streams);
    expect(result).toHaveLength(2);
    expect(result[0].wsId).toBe('ws1');
    expect(result[1]).toMatchObject({ wsId: null, wsName: null });
    expect(result[1].items.map((i) => i.id)).toEqual(['i1']);
  });

  it('returns only an unassigned group when streams list is empty', () => {
    const items = [item('i1', null), item('i2', 'ws_orphan')];
    const result = groupItemsByStream(items, []);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ wsId: null, wsName: null });
    expect(result[0].items).toHaveLength(2);
  });

  it('returns empty when items list is empty', () => {
    expect(groupItemsByStream([], [ws('ws1', 'Alpha')])).toHaveLength(0);
    expect(groupItemsByStream([], [])).toHaveLength(0);
  });

  it('unassigned group is always last even when all other groups are present', () => {
    const streams = [ws('ws1', 'Alpha'), ws('ws2', 'Beta')];
    const items = [item('i_none', null), item('i1', 'ws1'), item('i2', 'ws2')];
    const result = groupItemsByStream(items, streams);
    expect(result[result.length - 1].wsId).toBeNull();
  });

  it('wsName is set on named groups and null on the unassigned group', () => {
    const streams = [ws('ws1', 'My Stream')];
    const items = [item('i1', 'ws1'), item('i2', null)];
    const result = groupItemsByStream(items, streams);
    expect(result[0].wsName).toBe('My Stream');
    expect(result[1].wsName).toBeNull();
  });
});

describe('streamHealth', () => {
  const it_ = (status: WorkItem['status'], points: number): WorkItem =>
    anItem({ teamId: 'r', workStreamId: 'w', key: 'K', subject: 's', status, points });

  it('computes points-based completion, not count-based', () => {
    const h = streamHealth([it_('Complete', 13), it_('Not Started', 1)]);
    expect(h.totalPts).toBe(14);
    expect(h.donePts).toBe(13);
    expect(h.pct).toBe(93); // 13/14, not 50% by count
    expect(h.remainingPts).toBe(1);
  });

  it('counts open items with no estimate, treating 0 like null and ignoring completed ones', () => {
    const h = streamHealth([
      it_('Complete', 0), // finished: needs no estimate
      it_('Not Started', 0),
      anItem({ teamId: 'r', workStreamId: 'w', key: 'K', subject: 's', status: 'In Progress', points: null }),
      it_('Not Started', 3),
    ]);
    expect(h.openCount).toBe(3);
    expect(h.unpointedCount).toBe(2);
  });

  it('warns once a quarter of the open work is unpointed, not before', () => {
    expect(unpointedWarns({ openCount: 8, unpointedCount: 1 })).toBe(false);
    expect(unpointedWarns({ openCount: 8, unpointedCount: 2 })).toBe(true);
    expect(unpointedWarns({ openCount: 0, unpointedCount: 0 })).toBe(false);
  });

  it('sums blocked points', () => {
    const h = streamHealth([it_('Complete', 40), it_('Blocked', 5), it_('Blocked', 3)]);
    expect(h.blockedPts).toBe(8);
  });

  it('is 100% when all points are complete', () => {
    const h = streamHealth([it_('Complete', 8), it_('Complete', 5)]);
    expect(h.pct).toBe(100);
    expect(h.remainingPts).toBe(0);
  });

  it('produces non-zero points-by-status in STATUSES order', () => {
    const h = streamHealth([it_('Complete', 5), it_('Not Started', 2), it_('In Progress', 3)]);
    expect(h.pointsByStatus).toEqual([
      { k: 'Not Started', v: 2 },
      { k: 'In Progress', v: 3 },
      { k: 'Complete', v: 5 },
    ]);
  });

  it('is all-zero for an empty stream', () => {
    const h = streamHealth([]);
    expect(h).toMatchObject({ totalPts: 0, donePts: 0, remainingPts: 0, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: 0, unpointedCount: 0 });
  });
});

// ── Forward capacity-fit health ─────────────────────────────────────────────
describe('forward capacity-fit health', () => {
  // A calendar-relative release: one fully-past sprint, the active sprint, and two
  // future sprints. With daysOff 0, sprintVel == velocity, so capacity is exact.
  const calRelease = (): Plan => {
    const today = todayISO();
    const past: Sprint = aSprint({ id: 'p', name: 'P', startISO: addDays(today, -28), endISO: addDays(today, -15) });
    const active: Sprint = aSprint({ id: 'a', name: 'A', startISO: addDays(today, -5), endISO: addDays(today, 9) });
    const f1: Sprint = aSprint({ id: 'f1', name: 'F1', startISO: addDays(today, 10), endISO: addDays(today, 23) });
    const f2: Sprint = aSprint({ id: 'f2', name: 'F2', startISO: addDays(today, 24), endISO: addDays(today, 37) });
    return aPlan({ id: 'r', name: 'R', workStreams: [], events: [], sprints: [past, active, f1, f2] });
  };

  const hp = (remainingPts: number, itemCount = 1): StreamHealth => ({ itemCount, totalPts: remainingPts, donePts: 0, remainingPts, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: remainingPts > 0 ? itemCount : 0, unpointedCount: 0 });

  describe('remainingSprints', () => {
    it('excludes fully-past sprints and includes the active + future ones', () => {
      const ids = remainingSprints(calRelease()).map((s) => s.id);
      expect(ids).toEqual(['a', 'f1', 'f2']);
    });
  });

  describe('releaseCapacity', () => {
    it('splits remaining team capacity per contributing engineer', () => {
      const ctx = releaseCapacity(calRelease(), team(4, 40));
      expect(ctx.remainingSprintCount).toBe(3);
      expect(ctx.teamRemainingCap).toBe(120); // 40 × 3 remaining sprints
      expect(ctx.contributingCount).toBe(4);
      expect(ctx.perEngineerCap).toBe(30); // 120 / 4
    });

    it('is 0-safe when there is no team', () => {
      const ctx = releaseCapacity(calRelease(), undefined);
      expect(ctx.contributingCount).toBe(0);
      expect(ctx.perEngineerCap).toBe(0);
    });
  });

  describe('code freeze', () => {
    // Fixed-date sprints (not today-relative) so proration math is deterministic.
    const sp1 = sprint('2026-04-13', '2026-04-26'); // Mon–Sun, 10 business days
    const sp2 = sprint('2026-04-27', '2026-05-10'); // Mon–Sun, 10 business days
    // The plan-level window ends at the calendar's end; `horizonISO` pins that end
    // where a test needs it earlier (as slicePlan does), standing in for the
    // plan-wide freeze these cases were written against before v36.
    const freezeRelease = (horizonISO: string | null): Plan => ({
      ...aRoster({ id: 'r', name: 'R' }),
      workStreams: [], events: [], sprints: [sp1, sp2],
      ...(horizonISO ? { horizonISO } : {}),
      externalId: null, connector: null, sync: null, sprintLengthDays: 14,
    });
    const ws = (codeFreezeISO?: string | null): WorkStream => aStream({ id: 'ws', name: 'W', codeFreezeISO });
    const before = '2026-04-01'; // "today" earlier than both sprints — both are remaining

    describe('planEndISO', () => {
      it('is the last sprint end', () => {
        expect(planEndISO(freezeRelease(null))).toBe(sp2.endISO);
      });

      it('is the pinned horizon when the calendar was cut', () => {
        expect(planEndISO(freezeRelease('2026-04-20'))).toBe('2026-04-20');
      });
    });

    describe('effectiveStreamCodeFreeze', () => {
      it('falls to the calendar end when the stream has no deadline of its own', () => {
        expect(effectiveStreamCodeFreeze(freezeRelease('2026-04-20'), ws(null))).toBe('2026-04-20');
      });

      it("uses the stream's own override when set", () => {
        expect(effectiveStreamCodeFreeze(freezeRelease('2026-04-20'), ws('2026-05-05'))).toBe('2026-05-05');
      });

      it('takes the calendar end for the Unassigned bucket (ws null)', () => {
        expect(effectiveStreamCodeFreeze(freezeRelease('2026-04-20'), null)).toBe('2026-04-20');
      });
    });

    describe('releaseCapacity with a code freeze', () => {
      it('excludes sprints that start after the freeze and prorates the straddling one', () => {
        const ctx = releaseCapacity(freezeRelease('2026-04-20'), team(1, 100), before);
        expect(ctx.remainingSprintCount).toBe(1); // sp2 starts 04-27, after the freeze
        const factor = workdaysInRange(sp1.startISO, '2026-04-20') / workdaysInRange(sp1.startISO, sp1.endISO);
        expect(ctx.teamRemainingCap).toBeCloseTo(100 * factor);
      });

      it('counts a sprint in full when it ends on/before the freeze', () => {
        const ctx = releaseCapacity(freezeRelease(sp1.endISO), team(1, 100), before);
        expect(ctx.remainingSprintCount).toBe(1);
        expect(ctx.teamRemainingCap).toBe(100);
      });

      it('runs to the last sprint end by default', () => {
        const ctx = releaseCapacity(freezeRelease(null), team(1, 100), before);
        expect(ctx.remainingSprintCount).toBe(2);
        expect(ctx.teamRemainingCap).toBe(200);
      });

      it("uses a work stream's own freeze override when passed explicitly", () => {
        const r = freezeRelease('2026-04-20');
        const streamFreeze = effectiveStreamCodeFreeze(r, ws('2026-05-10'));
        const ctx = releaseCapacity(r, team(1, 100), before, streamFreeze);
        expect(ctx.remainingSprintCount).toBe(2); // stream's own freeze reaches through sp2
        expect(ctx.teamRemainingCap).toBe(200);
      });
    });

    describe('freezeSprintX', () => {
      const sprints = [sp1, sp2];

      it('is the left edge (index) when the date precedes all sprints', () => {
        expect(freezeSprintX(sprints, before)).toBe(0);
      });

      it('prorates within the straddling sprint, mirroring the capacity factor', () => {
        // Same proration releaseCapacity uses for the sprint the freeze falls inside.
        const expected = workdaysInRange(sp1.startISO, '2026-04-20') / workdaysInRange(sp1.startISO, sp1.endISO);
        expect(freezeSprintX(sprints, '2026-04-20')).toBeCloseTo(0 + expected); // 0.6 into sprint 0
      });

      it('offsets by the sprint index for a date in a later sprint', () => {
        const frac = workdaysInRange(sp2.startISO, '2026-05-03') / workdaysInRange(sp2.startISO, sp2.endISO);
        expect(freezeSprintX(sprints, '2026-05-03')).toBeCloseTo(1 + frac); // 1.5 — halfway through sprint 1
      });

      it('is sprints.length when the date is at/after the last sprint end (no cutoff)', () => {
        expect(freezeSprintX(sprints, sp2.endISO)).toBe(2);
        expect(freezeSprintX(sprints, '2026-06-01')).toBe(2);
      });
    });

    describe('streamCapacityCtx', () => {
      it('reuses the base capacity (identity) when the stream has no override', () => {
        const r = freezeRelease('2026-04-20');
        const base = releaseCapacity(r, team(1, 100), before);
        expect(streamCapacityCtx(r, team(1, 100), ws(null), base, before)).toBe(base);
      });

      it('reuses the base capacity for the Unassigned bucket (ws null)', () => {
        const r = freezeRelease('2026-04-20');
        const base = releaseCapacity(r, team(1, 100), before);
        expect(streamCapacityCtx(r, team(1, 100), null, base, before)).toBe(base);
      });

      it("recomputes against the stream's own freeze when it overrides", () => {
        const r = freezeRelease('2026-04-20'); // release freeze excludes sp2
        const base = releaseCapacity(r, team(1, 100), before);
        expect(base.remainingSprintCount).toBe(1);
        const streamCtx = streamCapacityCtx(r, team(1, 100), ws('2026-05-10'), base, before);
        expect(streamCtx).not.toBe(base);
        expect(streamCtx.remainingSprintCount).toBe(2); // stream freeze reaches through sp2
        expect(streamCtx.teamRemainingCap).toBe(200);
      });
    });
  });

  describe('streamContention', () => {
    it('flags over-allocation and scales engineers down proportionally', () => {
      const c = streamContention([2, 3, 4], 4);
      expect(c.totalRequired).toBe(9);
      expect(c.overAllocated).toBe(true);
      expect(c.scale).toBeCloseTo(4 / 9);
    });

    it('does not scale when demand fits the team', () => {
      const c = streamContention([2, 1], 4);
      expect(c.overAllocated).toBe(false);
      expect(c.scale).toBe(1);
    });
  });

  describe('streamForecast', () => {
    const ctx = () => releaseCapacity(calRelease(), team(4, 40)); // perEngineerCap 30, 3 sprints
    const noContention = streamContention([], 4);

    it('is unconfigured when engineersRequired is null', () => {
      const f = streamForecast(hp(50), null, ctx(), noContention);
      expect(f.verdict).toBe('unconfigured');
    });

    it('is not complete while open items remain unestimated', () => {
      const h: StreamHealth = { itemCount: 3, totalPts: 30, donePts: 30, remainingPts: 0, blockedPts: 0, pct: 100, pointsByStatus: [], openCount: 2, unpointedCount: 2 };
      const f = streamForecast(h, 2, ctx(), noContention);
      expect(f.verdict).toBe('unestimated');
      expect(f.summary).toMatch(/2 open items are not yet estimated/);
    });

    it('is complete when estimated work is all done', () => {
      const done: StreamHealth = { itemCount: 3, totalPts: 30, donePts: 30, remainingPts: 0, blockedPts: 0, pct: 100, pointsByStatus: [], openCount: 0, unpointedCount: 0 };
      const f = streamForecast(done, 2, ctx(), noContention);
      expect(f.verdict).toBe('complete');
    });

    it('is complete when all done even with no engineers set, or nothing ever estimated', () => {
      const done: StreamHealth = { itemCount: 3, totalPts: 0, donePts: 0, remainingPts: 0, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: 0, unpointedCount: 0 };
      expect(streamForecast(done, null, ctx(), noContention).verdict).toBe('complete');
    });

    it('is unestimated when items exist but none carry points', () => {
      const noPoints: StreamHealth = { itemCount: 4, totalPts: 0, donePts: 0, remainingPts: 0, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: 4, unpointedCount: 4 };
      const f = streamForecast(noPoints, 2, ctx(), noContention);
      expect(f.verdict).toBe('unestimated');
      expect(f.summary).toContain('4 items');
    });

    it('reports unestimated before engineers are even configured', () => {
      const noPoints: StreamHealth = { itemCount: 1, totalPts: 0, donePts: 0, remainingPts: 0, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: 1, unpointedCount: 1 };
      const f = streamForecast(noPoints, null, ctx(), noContention);
      expect(f.verdict).toBe('unestimated');
      expect(f.summary).toContain('1 item');
    });

    it('is no-work (never complete) for an empty stream', () => {
      // 0 remaining because nothing was ever created is not "all work complete" —
      // reading it as green is the failure docs/metrics.md warns about, and it put a
      // green chip on streams holding reserved capacity against nothing.
      const f = streamForecast(hp(0, 0), 2, ctx(), noContention);
      expect(f.verdict).toBe('no-work');
      expect(f.summary).toContain('No work items created');
    });

    it('still reports complete when created work is all done', () => {
      const done: StreamHealth = { itemCount: 3, totalPts: 30, donePts: 30, remainingPts: 0, blockedPts: 0, pct: 100, pointsByStatus: [], openCount: 0, unpointedCount: 0 };
      expect(streamForecast(done, 2, ctx(), noContention).verdict).toBe('complete');
    });

    it('prefers unconfigured over no-work — an unstaffed empty stream needs engineers first', () => {
      expect(streamForecast(hp(0, 0), null, ctx(), noContention).verdict).toBe('unconfigured');
    });

    it('says so in the summary when open items are unpointed', () => {
      const f = streamForecast({ ...hp(50), openCount: 6, unpointedCount: 2 }, 2, ctx(), noContention);
      expect(f.verdict).toBe('on-track');
      expect(f.summary).toMatch(/· 2 open items not yet pointed$/);
    });

    it('is on-track when remaining work fits capacity', () => {
      const f = streamForecast(hp(50), 2, ctx(), noContention); // cap = 2 × 30 = 60
      expect(f.verdict).toBe('on-track');
      expect(f.effectiveCap).toBe(60);
      expect(f.shortfallPts).toBeLessThanOrEqual(0);
    });

    it('is at-risk when remaining work exceeds capacity, with a shortfall', () => {
      const f = streamForecast(hp(80), 2, ctx(), noContention); // cap = 60
      expect(f.verdict).toBe('at-risk');
      expect(f.shortfallPts).toBeCloseTo(20);
      expect(f.sprintsShort).toBeGreaterThan(0);
      expect(f.summary).toContain('sprints required at 2 eng');
      expect(f.summary).toContain('(3 sprints remain)'); // ctx has 3 remaining sprints
    });

    it('downgrades a nominally-fine stream when the release is over-allocated', () => {
      const contended = streamContention([2, 3, 4], 4); // scale 4/9
      const f = streamForecast(hp(50), 2, ctx(), contended);
      expect(f.contended).toBe(true);
      expect(f.effectiveCap).toBeLessThan(f.nominalCap); // 26.7 < 60
      expect(f.verdict).toBe('at-risk');
      expect(f.summary).toContain('overbooked');
    });

    it('is at-risk with infinite runway when there is no forward capacity', () => {
      const ctx0 = releaseCapacity(calRelease(), undefined); // perEngineerCap 0
      const f = streamForecast(hp(20), 2, ctx0, streamContention([], 0));
      expect(f.verdict).toBe('at-risk');
      expect(Number.isFinite(f.runwaySprints)).toBe(false);
    });
  });

  describe('streamRunway', () => {
    const ctx = () => releaseCapacity(calRelease(), team(4, 40)); // perEngineerCap 30, 3 remaining sprints
    const noContention = streamContention([], 4); // scale 1 → effective cap == nominal
    const opts = (over: Partial<{ itemsBeyondNext: number; planningState: 'open' | 'deferred' | 'complete' }> = {}) => ({ itemsBeyondNext: 2, planningState: 'open' as const, ...over });
    // A fully-estimated health with custom remaining (totalPts == remaining + done).
    const estimated = (remainingPts: number, donePts = 0, itemCount = 3): StreamHealth =>
      ({ itemCount, totalPts: remainingPts + donePts, donePts, remainingPts, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: remainingPts > 0 ? itemCount : 0, unpointedCount: 0 });

    it('is unplanned (un-judgeable) when the stream has no items', () => {
      const r = streamRunway(hp(0, 0), 2, ctx(), noContention, opts());
      expect(r.verdict).toBe('unplanned');
      expect(r.judgeable).toBe(false);
      expect(r.alarm).toBe(false);
      expect(r.summary).toContain('reserved'); // surfaces the held capacity that can't be assessed
    });

    it('is unestimated (un-judgeable) when items exist but carry no points', () => {
      const noPoints: StreamHealth = { itemCount: 4, totalPts: 0, donePts: 0, remainingPts: 0, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: 4, unpointedCount: 4 };
      const r = streamRunway(noPoints, 2, ctx(), noContention, opts());
      expect(r.verdict).toBe('unestimated');
      expect(r.judgeable).toBe(false);
    });

    it('is unconfigured (un-judgeable) when engineersRequired is null', () => {
      const r = streamRunway(estimated(50), null, ctx(), noContention, opts());
      expect(r.verdict).toBe('unconfigured');
      expect(r.judgeable).toBe(false);
    });

    it('is planned when created work fills most of the held capacity', () => {
      // availableCap = 2 × 30 = 60; created 50 → unclaimed 10 = 0.5 sprints ≤ tolerance.
      const r = streamRunway(estimated(50), 2, ctx(), noContention, opts());
      expect(r.verdict).toBe('planned');
      expect(r.availableCap).toBe(60);
      expect(r.unclaimedRunway).toBe(10);
      expect(r.judgeable).toBe(true);
      expect(r.alarm).toBe(false);
    });

    it('is under-planned with an alarm when capacity is unclaimed and nothing is created beyond next', () => {
      // availableCap 60; created 10 → unclaimed 50 = 2.5 sprints > tolerance.
      const r = streamRunway(estimated(10), 2, ctx(), noContention, opts({ itemsBeyondNext: 0 }));
      expect(r.verdict).toBe('under-planned');
      expect(r.unclaimedRunway).toBe(50);
      expect(r.unclaimedSprints).toBeCloseTo(2.5);
      expect(r.alarm).toBe(true);
      expect(r.summary).toContain('pts over 3 sprints remaining at 2 eng capacity remaining');
      expect(r.summary).toContain('nothing created beyond the next sprint');
    });

    it('does not alarm when work is created beyond the next sprint', () => {
      const r = streamRunway(estimated(10), 2, ctx(), noContention, opts({ itemsBeyondNext: 3 }));
      expect(r.verdict).toBe('under-planned');
      expect(r.alarm).toBe(false);
    });

    it('deferred (mute) silences the alarm but never promotes to green', () => {
      const r = streamRunway(estimated(10), 2, ctx(), noContention, opts({ itemsBeyondNext: 0, planningState: 'deferred' }));
      expect(r.verdict).toBe('under-planned'); // still flagged, not planned/green
      expect(r.alarm).toBe(false);
      expect(r.summary).toContain('muted');
    });

    it('reads a finished stream as closing out while its deadline is ahead, never under-planned or over-reserved', () => {
      // All created work complete but capacity is still held for 3 sprints. Before v36
      // this read under-planned (open) or over-reserved (scope settled): every sprint
      // left before the deadline counted as held capacity nothing used.
      const closeOut = { closed: false, dateISO: '2026-06-05', by: 'the 9.1 freeze' };
      for (const planningState of ['open', 'complete'] as const) {
        const r = streamRunway(estimated(0, 30), 2, ctx(), noContention, { ...opts({ itemsBeyondNext: 0, planningState }), closeOut });
        expect(r.verdict).toBe('done');
        expect(r.overReservedPts).toBe(0);
        expect(r.alarm).toBe(false);
        expect(r.summary).toContain('closes out at the 9.1 freeze');
      }
    });

    it('reads a finished stream past its close-out as closed out, whatever its engineer count', () => {
      const closeOut = { closed: true, dateISO: '2026-04-10', by: 'the 9.0 freeze' };
      expect(streamRunway(estimated(0, 30), null, ctx(), noContention, { ...opts(), closeOut }).verdict).toBe('complete');
    });

    it('is past its deadline when no sprints remain and work is open', () => {
      const over: ReleaseCapacity = { remainingSprintCount: 0, teamRemainingCap: 0, contributingCount: 4, perEngineerCap: 0 };
      const r = streamRunway(estimated(50), 2, over, noContention, opts());
      expect(r.verdict).toBe('past-deadline');
      expect(r.judgeable).toBe(true);
    });

    it('uses contention-adjusted capacity so an overbooked, over-capacity stream is not under-planned', () => {
      // Mirrors the real Search-Revamp case: with the team overbooked, the stream's
      // effective share shrinks below its remaining work, so there is no "unclaimed"
      // capacity and it can't read under-planned while the forecast calls it at-risk.
      const contended = streamContention([2, 3, 4, 3], 4); // totalRequired 12, scale 1/3
      const r = streamRunway(estimated(35), 2, ctx(), contended, opts({ itemsBeyondNext: 0 }));
      // effective cap = 2 × (1/3) × 30 = 20 < 35 remaining → nothing unclaimed.
      expect(r.contended).toBe(true);
      expect(r.availableCap).toBeCloseTo(20);
      expect(r.unclaimedRunway).toBe(0);
      expect(r.verdict).not.toBe('under-planned');
      // Without contention the same stream WOULD look under-planned (nominal 60 vs 35).
      expect(streamRunway(estimated(35), 2, ctx(), noContention, opts()).verdict).toBe('under-planned');
    });
  });

  describe('remainingByFreeze', () => {
    // Two future sprints; the freeze falls between them, so f1 is pre-freeze and f2 post.
    const rel = calRelease();
    const sprints = rel.sprints; // [past, active, f1, f2]
    const freeze = sprints[2].endISO; // end of f1 → f2 starts after it
    const item = (sprintId: string | null, status: WorkItem['status'], points: number): WorkItem =>
      anItem({ teamId: 'r', workStreamId: 'w', key: 'K', subject: 's', sprintId, status, points });

    it('buckets not-Complete points by sprint start vs the freeze', () => {
      const split = remainingByFreeze([item('f1', 'Not Started', 5), item('f2', 'Not Started', 8)], sprints, freeze);
      expect(split.preFreezePts).toBe(5);
      expect(split.postFreezePts).toBe(8);
    });

    it('counts unassigned (null-sprint) items as pre-freeze', () => {
      const split = remainingByFreeze([item(null, 'Not Started', 3)], sprints, freeze);
      expect(split).toEqual({ preFreezePts: 3, postFreezePts: 0 });
    });

    it('excludes Complete items from both buckets', () => {
      const split = remainingByFreeze([item('f1', 'Complete', 5), item('f2', 'Complete', 8)], sprints, freeze);
      expect(split).toEqual({ preFreezePts: 0, postFreezePts: 0 });
    });
  });

  describe('freeze split feeds forecast + runway', () => {
    const ctx = () => releaseCapacity(calRelease(), team(4, 40)); // perEngineerCap 30, 3 sprints
    const noContention = streamContention([], 4);
    const estimated = (remainingPts: number, donePts = 0, itemCount = 3): StreamHealth =>
      ({ itemCount, totalPts: remainingPts + donePts, donePts, remainingPts, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: remainingPts > 0 ? itemCount : 0, unpointedCount: 0 });

    it('forecast: post-freeze work does not inflate the at-risk shortfall', () => {
      // 80 pts remaining but only 50 land before the freeze; cap 60. Measured on the
      // pre-freeze 50 → on-track, with the 30 post-freeze pts called out separately.
      const f = streamForecast(estimated(80), 2, ctx(), noContention, /* preFreeze */ 50);
      expect(f.verdict).toBe('on-track');
      expect(f.remainingPts).toBe(50);
      expect(f.postFreezeRemainingPts).toBe(30);
      expect(f.summary).toContain('30 pts scheduled after freeze');
    });

    it('forecast: without the split the same work reads at-risk (regression guard)', () => {
      const f = streamForecast(estimated(80), 2, ctx(), noContention); // no split → all 80 measured
      expect(f.verdict).toBe('at-risk');
      expect(f.postFreezeRemainingPts).toBe(0);
    });

    it('forecast: all-post-freeze work reads "nothing due before freeze" while the freeze is AHEAD', () => {
      const f = streamForecast(estimated(40), 2, ctx(), noContention, /* preFreeze */ 0);
      expect(f.verdict).toBe('on-track');
      expect(f.summary).toContain('Nothing due before freeze');
      expect(f.summary).toContain('40 pts scheduled after freeze');
    });

    it('forecast: the same work is at-risk once the freeze has PASSED', () => {
      // No capacity window left (the stream's freeze is behind us) and 40 pts still
      // open. The pre-freeze slice is empty either way, so the shortfall arithmetic
      // reads 0 − 0 = fits; measuring the stranded remainder is what stops a stream
      // that has already missed its freeze from showing green.
      const elapsed: ReleaseCapacity = { remainingSprintCount: 0, teamRemainingCap: 0, contributingCount: 4, perEngineerCap: 0 };
      const f = streamForecast(estimated(40), 2, elapsed, noContention, /* preFreeze */ 0);
      expect(f.verdict).toBe('at-risk');
      expect(f.summary).toContain('Freeze passed with 40 pts outstanding');
    });

    it('forecast: a finished stream stays complete when its freeze has passed', () => {
      // Nothing outstanding → nothing stranded, so the elapsed window is not a failure.
      const elapsed: ReleaseCapacity = { remainingSprintCount: 0, teamRemainingCap: 0, contributingCount: 4, perEngineerCap: 0 };
      const done: StreamHealth = { itemCount: 3, totalPts: 40, donePts: 40, remainingPts: 0, blockedPts: 0, pct: 100, pointsByStatus: [], openCount: 0, unpointedCount: 0 };
      expect(streamForecast(done, 2, elapsed, noContention, 0).verdict).toBe('complete');
    });

    it('runway: post-freeze created work does not mask an under-planned window', () => {
      // availableCap 60; 60 pts created but only 10 pre-freeze → 50 unclaimed → under-planned.
      const r = streamRunway(estimated(60), 2, ctx(), noContention, { itemsBeyondNext: 0, planningState: 'open', remainingPreFreezePts: 10 });
      expect(r.verdict).toBe('under-planned');
      expect(r.createdRemainingPts).toBe(10);
      expect(r.unclaimedRunway).toBe(50);
    });
  });

  describe('scope-settled → over-reserved', () => {
    const ctx = () => releaseCapacity(calRelease(), team(4, 40)); // perEngineerCap 30, 3 sprints
    const noContention = streamContention([], 4);
    const estimated = (remainingPts: number, donePts = 0, itemCount = 3): StreamHealth =>
      ({ itemCount, totalPts: remainingPts + donePts, donePts, remainingPts, blockedPts: 0, pct: 0, pointsByStatus: [], openCount: remainingPts > 0 ? itemCount : 0, unpointedCount: 0 });
    const opts = (planningState: 'open' | 'deferred' | 'complete', over = {}) => ({ itemsBeyondNext: 0, planningState, ...over });

    it('reads over-reserved (not under-planned) when scope is complete and capacity is slack', () => {
      // availableCap 60; scope 10 → 50 unclaimed. Open would be under-planned; complete → over-reserved.
      const r = streamRunway(estimated(10), 2, ctx(), noContention, opts('complete'));
      expect(r.verdict).toBe('over-reserved');
      expect(r.overReservedPts).toBe(50);
      expect(r.alarm).toBe(false);
      expect(r.summary).toContain('Scope settled');
    });

    it('reads planned (green) when scope is complete and capacity matches', () => {
      const r = streamRunway(estimated(55), 2, ctx(), noContention, opts('complete'));
      expect(r.verdict).toBe('planned');
      expect(r.overReservedPts).toBe(0);
    });

    it('a scope-settled stream with no items is over-reserved, not unplanned', () => {
      const r = streamRunway(estimated(0, 0, 0), 2, ctx(), noContention, opts('complete'));
      expect(r.verdict).toBe('over-reserved');
      expect(r.overReservedPts).toBe(60);
      expect(r.judgeable).toBe(true);
    });

    it('the same empty stream while open is unplanned (un-judgeable)', () => {
      const r = streamRunway(estimated(0, 0, 0), 2, ctx(), noContention, opts('open'));
      expect(r.verdict).toBe('unplanned');
      expect(r.judgeable).toBe(false);
    });
  });

  describe('reservationBalance', () => {
    it('suggests moving reserved engineers from scope-settled slack to at-risk shortfall', () => {
      const bal = reservationBalance([
        { name: 'Infra', shortfallPts: 0, atRisk: false, overReservedPts: 60, perEngineerCap: 30 }, // 2 eng slack
        { name: 'Checkout', shortfallPts: 30, atRisk: true, overReservedPts: 0, perEngineerCap: 30 }, // 1 eng short
      ]);
      expect(bal.overReservedEngineers).toBeCloseTo(2);
      expect(bal.shortEngineers).toBeCloseTo(1);
      expect(bal.rebalanceable).toBe(true);
      expect(bal.summary).toContain('Infra');
      expect(bal.summary).toContain('Checkout');
      expect(bal.summary).toContain('1.0 eng'); // movable = min(2, 1)
    });

    it('is not rebalanceable when there is slack but no at-risk shortfall', () => {
      const bal = reservationBalance([
        { name: 'Infra', shortfallPts: 0, atRisk: false, overReservedPts: 60, perEngineerCap: 30 },
      ]);
      expect(bal.rebalanceable).toBe(false);
      expect(bal.summary).toBe('');
    });

    it('ignores at-risk shortfall below half an engineer', () => {
      const bal = reservationBalance([
        { name: 'Infra', shortfallPts: 0, atRisk: false, overReservedPts: 60, perEngineerCap: 30 },
        { name: 'Tiny', shortfallPts: 3, atRisk: true, overReservedPts: 0, perEngineerCap: 30 }, // 0.1 eng
      ]);
      expect(bal.rebalanceable).toBe(false);
    });
  });
});

describe('buildSprints length', () => {
  it('defaults to 14-day sprints', () => {
    const sps = buildSprints('2026-04-13', {}, 2);
    expect(sps[0].startISO).toBe('2026-04-13');
    expect(sps[0].endISO).toBe('2026-04-26'); // 14 calendar days inclusive
    expect(sps[1].startISO).toBe('2026-04-27');
  });

  it('honors a custom uniform length (3 weeks)', () => {
    const sps = buildSprints('2026-04-13', {}, 2, 21);
    expect(sps[0].endISO).toBe('2026-05-03'); // 21 days inclusive
    expect(sps[1].startISO).toBe('2026-05-04');
    expect(workdaysInRange(sps[0].startISO, sps[0].endISO)).toBe(15);
  });
});

describe('releaseLedger', () => {
  // One fully-past sprint, the active one, and two future — the same shape the
  // forward capacity tests use, so the two readings can be compared directly.
  const calRelease = (over: Partial<Plan> = {}): Plan => {
    const today = todayISO();
    return aPlan({
      workStreams: [],
      sprints: [
        aSprint({ id: 'p', name: 'P', startISO: addDays(today, -28), endISO: addDays(today, -15) }),
        aSprint({ id: 'a', name: 'A', startISO: addDays(today, -5), endISO: addDays(today, 9) }),
        aSprint({ id: 'f1', name: 'F1', startISO: addDays(today, 10), endISO: addDays(today, 23) }),
        aSprint({ id: 'f2', name: 'F2', startISO: addDays(today, 24), endISO: addDays(today, 37) }),
      ],
      ...over,
    });
  };

  it('counts every sprint, where releaseCapacity counts only those remaining', () => {
    const r = calRelease();
    expect(releaseCapacity(r, team(4, 40)).remainingSprintCount).toBe(3);
    const led = releaseLedger(r, team(4, 40));
    expect(led.sprintCount).toBe(4);
    expect(led.totalCap).toBe(160); // 40 × 4, including the elapsed sprint
    expect(led.perEngineerCap).toBe(40); // 160 / 4
  });

  it("honors an elapsed sprint's frozen commitment over the team's current velocity", () => {
    const r = calRelease();
    r.sprints[0].plannedVelocity = 25; // what P actually committed, before a re-set
    // 25 frozen + 3 × 40 live. Lowering or raising team.velocity now cannot rewrite P.
    expect(releaseLedger(r, team(4, 40)).totalCap).toBe(145);
  });

  it('excludes sprints starting after the freeze and prorates the straddling one', () => {
    const r = calRelease();
    const freeze = addDays(todayISO(), 15); // inside f1
    r.horizonISO = freeze;
    const led = releaseLedger(r, team(1, 100));
    expect(led.sprintCount).toBe(3); // f2 starts after the freeze
    const f1 = r.sprints[2];
    const factor = workdaysInRange(f1.startISO, freeze) / workdaysInRange(f1.startISO, f1.endISO);
    expect(led.totalCap).toBeCloseTo(200 + 100 * factor);
  });

  it('does not move as the release runs — the property the forward view lacks', () => {
    // Same release, same inputs: the ledger takes no `today` at all, so there is
    // no clock for a verdict to drift against.
    const r = calRelease();
    expect(releaseLedger(r, team(4, 40))).toEqual(releaseLedger(r, team(4, 40)));
  });

  it('is 0-safe when there is no team', () => {
    const led = releaseLedger(calRelease(), undefined);
    expect(led.totalCap).toBe(0);
    expect(led.perEngineerCap).toBe(0);
  });
});

describe('velocityAttainment', () => {
  const today = todayISO();
  // Two elapsed sprints + one active. daysOff 0 so sprintVel == team velocity.
  const mkRelease = (): Plan => ({
    ...aRoster({ id: 'r', name: 'R' }),
    workStreams: [], events: [], connector: null, sync: null,
    sprints: [
      aSprint({ id: 'e1', name: 'Sprint 1', startISO: addDays(today, -42), endISO: addDays(today, -29) }),
      aSprint({ id: 'e2', name: 'Sprint 2', startISO: addDays(today, -28), endISO: addDays(today, -15) }),
      aSprint({ id: 'a', name: 'Sprint 3', startISO: addDays(today, -5), endISO: addDays(today, 9) }),
    ],
    sprintLengthDays: 14,
  } as Plan);

  const item = (sprintId: string, status: WorkItem['status'], points: number): WorkItem =>
    anItem({ teamId: 'r', workStreamId: null, sprintId, key: 'K', subject: 's', status, points });

  it('measures only elapsed sprints and rolls up attainment', () => {
    const r = mkRelease();
    const items = [
      item('e1', 'Complete', 30),
      item('e2', 'Complete', 20),
      item('e2', 'In Progress', 100),  // not complete → excluded from actual
      item('a', 'Complete', 999), // active sprint → excluded entirely
    ];
    const v = velocityAttainment(r, team(1, 40), items, today);
    expect(v.perSprint.map((s) => s.sprint.id)).toEqual(['e1', 'e2']);
    expect(v.totalPlanned).toBe(80); // 40 × 2 elapsed sprints
    expect(v.totalActual).toBe(50); // 30 + 20
    expect(v.attainmentPct).toBe(63); // round(50/80)
    expect(v.verdict).toBe('under');
  });

  it('is on-track when delivery meets the plan', () => {
    const r = mkRelease();
    const items = [item('e1', 'Complete', 40), item('e2', 'Complete', 38)];
    const v = velocityAttainment(r, team(1, 40), items, today);
    expect(v.verdict).toBe('on-track'); // 78/80 = 98%
  });

  it('reports none when no sprint has elapsed', () => {
    const r: Plan = { ...mkRelease(), sprints: [
      aSprint({ id: 'a', name: 'Sprint 1', startISO: addDays(today, -5), endISO: addDays(today, 9) }),
    ] };
    const v = velocityAttainment(r, team(1, 40), [], today);
    expect(elapsedSprints(r, today)).toHaveLength(0);
    expect(v.attainmentPct).toBeNull();
    expect(v.verdict).toBe('none');
  });

  it("reports no-baseline when sprints have elapsed but the team velocity is unset", () => {
    // Connector default: sprints have run, but velocity is still 0 → no planned total.
    const r = mkRelease();
    const items = [item('e1', 'Complete', 12), item('e2', 'Complete', 8)];
    const v = velocityAttainment(r, team(4, 0), items, today);
    expect(elapsedSprints(r, today)).toHaveLength(2); // sprints DID elapse
    expect(v.totalPlanned).toBe(0);
    expect(v.totalActual).toBe(20); // delivery is still measured
    expect(v.attainmentPct).toBeNull();
    expect(v.verdict).toBe('no-baseline'); // not the misleading 'none'
  });

  it('treats a frozen plannedVelocity of 0 as no baseline, re-deriving live', () => {
    // A sprint stamped 0 while the velocity was unset must not stay trapped at 0
    // once a real velocity is set — plannedVel re-derives it.
    const r = mkRelease();
    r.sprints[0].plannedVelocity = 0; // stale zero baseline
    const v = velocityAttainment(r, team(1, 40), [item('e1', 'Complete', 40)], today);
    expect(v.perSprint[0].planned).toBe(40); // re-derived from the now-set velocity, not 0
  });

  it('reads a frozen plannedVelocity baseline instead of the live derivation', () => {
    const r = mkRelease();
    // Freeze e1 at 40 (its commitment); leave e2 live.
    r.sprints[0].plannedVelocity = 40;
    const items = [item('e1', 'Complete', 20), item('e2', 'Complete', 20)];
    // Lower the team velocity to 28. e1 stays planned-40 (frozen); e2 redraws to 28.
    const v = velocityAttainment(r, team(1, 28), items, today);
    expect(v.perSprint.map((s) => s.planned)).toEqual([40, 28]);
    expect(v.totalPlanned).toBe(68); // 40 (frozen) + 28 (live) — past not rewritten
  });
});

describe('plannedVel', () => {
  it('returns the frozen baseline when present, ignoring the live velocity', () => {
    const sp = { ...sprint('2026-04-13', '2026-04-26'), plannedVelocity: 33 };
    expect(plannedVel(team(2, 50), sp)).toBe(33);
  });
  it('derives live from team velocity when the baseline is null', () => {
    const sp = sprint('2026-04-13', '2026-04-26'); // 10 business days, daysOff 0
    expect(plannedVel(team(1, 40), sp)).toBe(40); // == sprintVel
  });
});

describe('velocitySuggestion', () => {
  const today = todayISO();
  const mkRelease = (): Plan => ({
    ...aRoster({ id: 'r', name: 'R' }),
    workStreams: [], events: [], connector: null, sync: null, sprintLengthDays: 14,
    sprints: [
      aSprint({ id: 'e1', name: 'S1', startISO: addDays(today, -56), endISO: addDays(today, -43), plannedVelocity: 40 }),
      aSprint({ id: 'e2', name: 'S2', startISO: addDays(today, -42), endISO: addDays(today, -29), plannedVelocity: 40 }),
      aSprint({ id: 'e3', name: 'S3', startISO: addDays(today, -28), endISO: addDays(today, -15), plannedVelocity: 40 }),
      aSprint({ id: 'a', name: 'S4', startISO: addDays(today, -5), endISO: addDays(today, 9) }),
    ],
  } as Plan);
  const item = (sprintId: string, points: number): WorkItem =>
    anItem({ teamId: 'r', workStreamId: null, sprintId, status: 'Complete', points });

  it('averages the last N elapsed sprints and flags a material gap', () => {
    const r = mkRelease();
    const items = [item('e1', 8), item('e2', 12), item('e3', 13), item('a', 999)];
    const s = velocitySuggestion(r, team(1, 40), items, 3, today)!;
    expect(s.sampleSize).toBe(3);
    expect(s.recentAvg).toBe(11); // round((8+12+13)/3)
    expect(s.currentVelocity).toBe(40);
    expect(s.delta).toBe(-29);
    expect(s.meaningful).toBe(true);
  });

  it('windows to the most recent sprints', () => {
    const r = mkRelease();
    const items = [item('e1', 100), item('e2', 10), item('e3', 10)]; // e1 outside a 2-window
    const s = velocitySuggestion(r, team(1, 40), items, 2, today)!;
    expect(s.sampleSize).toBe(2);
    expect(s.recentAvg).toBe(10);
  });

  it('is not meaningful when recent delivery tracks the set velocity', () => {
    const r = mkRelease();
    const items = [item('e1', 39), item('e2', 41), item('e3', 40)];
    const s = velocitySuggestion(r, team(1, 40), items, 3, today)!;
    expect(s.recentAvg).toBe(40);
    expect(s.meaningful).toBe(false);
  });

  it('returns null when no sprint has elapsed', () => {
    const r: Plan = { ...mkRelease(), sprints: [
      aSprint({ id: 'a', name: 'S1', startISO: addDays(today, -5), endISO: addDays(today, 9) }),
    ] };
    expect(velocitySuggestion(r, team(1, 40), [], 3, today)).toBeNull();
  });
});

describe('deliveredPts — recorded closes', () => {
  const team = aTeamOf(3, 30);
  // sp1 ended 26 Apr; after it ended, an item left in it was finished.
  const AFTER = '2026-06-01';
  const r = aPlan();
  const sp1 = r.sprints[0];
  const done = anItem({ id: 'a', sprintId: 'sp1', points: 5, status: 'Complete' });
  const lateFinish = anItem({ id: 'b', sprintId: 'sp1', points: 8, status: 'Complete' });
  const withClosing = (closeItems: WorkItem[]): Plan => ({
    ...r,
    sprints: r.sprints.map((sp) =>
      sp.id === 'sp1' ? { ...sp, closing: buildSprintReading(r, team, sp, closeItems, sp.endISO) } : sp,
    ),
  });

  it('reads an observed sprint from its closing, not from today', () => {
    // At close, b was still In Progress; it was finished later and never moved.
    const recorded = withClosing([done, { ...lateFinish, status: 'In Progress' }]);
    expect(deliveredPts(recorded.sprints[0], [done, lateFinish])).toEqual({ pts: 5, recorded: true });
  });

  it('falls back to today for a sprint nobody observed', () => {
    expect(deliveredPts(sp1, [done, lateFinish])).toEqual({ pts: 13, recorded: false });
  });

  it('feeds attainment and the suggestion the same number', () => {
    const recorded = withClosing([done, { ...lateFinish, status: 'In Progress' }]);
    const v = velocityAttainment(recorded, team, [done, lateFinish], AFTER);
    expect(v.perSprint[0]).toMatchObject({ actual: 5, recorded: true });
    expect(v.recordedSprints).toBe(1);
    expect(v.perSprint[1]).toMatchObject({ recorded: false });
    // Suggestion's mean over the same two sprints: (5 + 0) / 2, rounded.
    expect(velocitySuggestion(recorded, team, [done, lateFinish], 3, AFTER)!.recentAvg).toBe(3);
  });
});

describe('blockedAge', () => {
  it('counts calendar days from the first sighting, as a lower bound', () => {
    expect(blockedAge({ status: 'Blocked', blockedSinceISO: '2026-04-13' }, '2026-04-20')).toEqual({ sinceISO: '2026-04-13', days: 7, long: true });
    expect(blockedAge({ status: 'Blocked', blockedSinceISO: '2026-04-15' }, '2026-04-20')!.long).toBe(false);
  });

  it('is null for an item not Blocked, or Blocked but not yet seen', () => {
    expect(blockedAge({ status: 'In Progress', blockedSinceISO: '2026-04-13' }, '2026-04-20')).toBeNull();
    expect(blockedAge({ status: 'Blocked', blockedSinceISO: null }, '2026-04-20')).toBeNull();
  });
});

describe('streamDeadlines', () => {
  it('lists every stream with a deadline of its own, with its build and source, earliest first', () => {
    const plan = aPlan({
      workStreams: [
        aStream({ id: 'build', name: 'Build', targetBuild: '1.1' }),
        aStream({ id: 'own', name: 'Own', codeFreezeISO: '2026-04-20' }),
        aStream({ id: 'none', name: 'None' }),
        aStream({ id: 'muted', name: 'Muted', codeFreezeISO: '2026-04-14', muted: true }),
      ],
      buildDeadlines: { build: { dateISO: '2026-05-15', build: '1.1', missed: null } },
    });
    expect(streamDeadlines(plan)).toEqual([
      { id: 'own', name: 'Own', dateISO: '2026-04-20', build: null, source: 'stream override' },
      { id: 'build', name: 'Build', dateISO: '2026-05-15', build: '1.1', source: 'build 1.1' },
    ]);
  });
});

describe('forwardContention', () => {
  const sprints = [
    aSprint({ id: 'a', startISO: '2026-04-13', endISO: '2026-04-24' }),
    aSprint({ id: 'b', startISO: '2026-04-27', endISO: '2026-05-08' }),
    aSprint({ id: 'c', startISO: '2026-05-11', endISO: '2026-05-22' }),
  ];
  const plan = { sprints };
  const team = aTeamOf(4, 40);
  const today = '2026-04-13';

  it('holds each stream only through its own deadline', () => {
    const fc = forwardContention(plan, [
      { id: 'early', engineersRequired: 3, freezeISO: '2026-04-24' },
      { id: 'late', engineersRequired: 2, freezeISO: '2026-05-22' },
    ], 4, today);
    expect(fc.perSprint.map((s) => s.contention.totalRequired)).toEqual([5, 2, 2]);
    expect(fc.perSprint.map((s) => s.streamIds)).toEqual([['early', 'late'], ['late'], ['late']]);
    expect(fc.overbookedSprints).toBe(1);
    expect(fc.plan).toMatchObject({ totalRequired: 5, overAllocated: true, scale: 0.8, overbooked: { fromISO: '2026-04-13', toISO: '2026-04-24' } });

    // The early stream works only in the overbooked sprint; the late one is short
    // there and fully staffed for the two after it.
    expect(contentionInWindow(fc, team, '2026-04-24', 4).scale).toBeCloseTo(0.8);
    const late = contentionInWindow(fc, team, '2026-05-22', 4);
    expect(late.scale).toBeCloseTo((0.8 + 1 + 1) / 3);
    expect(late.totalRequired).toBe(5);
  });

  it('reduces to the flat reading when every deadline is the same', () => {
    const demands = [
      { id: 'x', engineersRequired: 3, freezeISO: '2026-05-22' },
      { id: 'y', engineersRequired: 3, freezeISO: '2026-05-22' },
    ];
    const flat = streamContention([3, 3], 4);
    const fc = forwardContention(plan, demands, 4, today);
    expect(contentionInWindow(fc, team, '2026-05-22', 4)).toMatchObject({ totalRequired: 6, overAllocated: true });
    expect(contentionInWindow(fc, team, '2026-05-22', 4).scale).toBeCloseTo(flat.scale);
    expect(fc.plan.scale).toBeCloseTo(flat.scale);
  });

  it('weights a sprint the freeze falls inside by the part before it', () => {
    // Freeze on Wednesday of sprint b: b counts for 3 of its 10 workdays.
    const fc = forwardContention(plan, [
      { id: 'x', engineersRequired: 8, freezeISO: '2026-04-24' },
      { id: 'y', engineersRequired: 2, freezeISO: '2026-05-22' },
    ], 4, today);
    const w = contentionInWindow(fc, team, '2026-04-29', 4);
    expect(w.scale).toBeCloseTo((10 * 0.4 + 3 * 1) / 13);
  });

  it('skips ended sprints, and a window with none left is uncontended', () => {
    const fc = forwardContention(plan, [{ id: 'x', engineersRequired: 9, freezeISO: '2026-04-24' }], 4, '2026-05-01');
    expect(fc.perSprint.map((s) => s.sprint.id)).toEqual(['b', 'c']);
    expect(fc.plan.overAllocated).toBe(false);
    expect(contentionInWindow(fc, team, '2026-04-24', 4)).toMatchObject({ overAllocated: false, scale: 1 });
  });

  it('reads the sprints a non-competing stream would work in', () => {
    const fc = forwardContention(plan, [{ id: 'x', engineersRequired: 8, freezeISO: '2026-05-22' }], 4, today);
    // A muted stream, say: not a demand, but it works in sprints where the team is at half.
    expect(contentionInWindow(fc, team, '2026-05-22', 4).scale).toBeCloseTo(0.5);
  });
});

describe('assessStreams with staggered deadlines', () => {
  it('stops charging a stream against sprints after its deadline', () => {
    const plan = aPlan({
      sprints: [
        aSprint({ id: 'a', startISO: '2026-04-13', endISO: '2026-04-24' }),
        aSprint({ id: 'b', startISO: '2026-04-27', endISO: '2026-05-08' }),
      ],
      workStreams: [
        aStream({ id: 'early', engineersRequired: 3, codeFreezeISO: '2026-04-24' }),
        aStream({ id: 'late', engineersRequired: 2 }),
      ],
    });
    const items = [
      anItem({ id: 'i1', workStreamId: 'early', sprintId: 'a', points: 5 }),
      anItem({ id: 'i2', workStreamId: 'late', sprintId: 'b', points: 5 }),
    ];
    const a = assessStreams(plan, aTeamOf(4, 40), items, { today: '2026-04-13' });
    expect(a.contention).toMatchObject({ totalRequired: 5, overAllocated: true });
    expect(a.forward.overbookedSprints).toBe(1);
    expect(a.byId.get('early')!.contention.scale).toBeCloseTo(0.8);
    expect(a.byId.get('late')!.contention.scale).toBeCloseTo(0.9);
    expect(a.byId.get('late')!.forecast.summary).toContain('team overbooked Apr 13 – Apr 24 (5 req / 4 avail)');
  });
});

describe('a missed target with no next build', () => {
  it('falls to the calendar end and says why', () => {
    const plan = aPlan({ workStreams: [aStream({ id: 'w', targetBuild: '9.0' })], buildDeadlines: { w: { dateISO: null, build: null, missed: '9.0' } } });
    expect(effectiveStreamCodeFreeze(plan, plan.workStreams[0])).toBe(plan.sprints[1].endISO);
    expect(streamFreezeSource(plan, plan.workStreams[0])).toBe('missed 9.0, no next build');
    expect(streamDeadlines(plan)).toEqual([]);
  });
});
