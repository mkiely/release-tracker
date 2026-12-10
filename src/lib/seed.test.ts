import { describe, expect, it } from 'vitest';
import { DEMO_ACTIVE_SPRINT, DEMO_STREAM_CASES, DEMO_TEAM_ID, demoBuilds, seed } from './seed';
import { planOf } from './plan';
import { addDays, dOf, todayISO } from './dates';
import { SCHEMA_VERSION } from '../types';
import { segmentsOfItems, sprintIndex } from './streamTimeline';
import { assessStreams } from './streamAssessment';

const today = todayISO();
const s = seed(today);
const team = s.teams[0];
const plan = planOf(team, today, s.builds);
const stream = (name: string) => team.workStreams.find((w) => w.name === name)!;
const itemsOf = (name: string) => s.items.filter((i) => i.workStreamId === stream(name).id);

describe('seed', () => {
  it('produces one local team at the current schema version, with no legacy links to redirect', () => {
    expect(s.version).toBe(SCHEMA_VERSION);
    expect(s.awaitingSeed).toBeFalsy();
    expect(s.teams.map((t) => t.id)).toEqual([DEMO_TEAM_ID]);
    expect(team.connector).toBeNull();
    expect(s.meta.releaseRedirects).toBeUndefined();
    expect(s.items.every((i) => i.teamId === DEMO_TEAM_ID)).toBe(true);
  });

  it('is deterministic: the same day seeds the same state, ids and all', () => {
    expect(seed('2026-12-09')).toEqual(seed('2026-12-09'));
  });

  it('snaps to Monday: every sprint starts on one, and any day of a week lands in the same place', () => {
    for (let k = 0; k < 7; k++) {
      const day = addDays('2026-12-07', k);
      const t = seed(day).teams[0];
      expect(t.sprints.every((sp) => dOf(sp.startISO).getDay() === 1), day).toBe(true);
      expect(t.sprints[0].startISO, day).toBe(seed('2026-12-07').teams[0].sprints[0].startISO);
      const active = t.sprints.findIndex((sp) => sp.startISO <= day && day <= sp.endISO);
      expect(active, day).toBe(DEMO_ACTIVE_SPRINT);
    }
    // The next Monday moves the whole calendar on a week.
    expect(seed('2026-12-14').teams[0].sprints[0].startISO).toBe(addDays(seed('2026-12-07').teams[0].sprints[0].startISO, 7));
  });

  it('keeps variable sprint lengths and days off, as a connector calendar can have', () => {
    const lengths = team.sprints.map((sp) => Math.round((dOf(sp.endISO).getTime() - dOf(sp.startISO).getTime()) / 86_400_000) + 1);
    expect(new Set(lengths)).toEqual(new Set([7, 14, 21]));
    expect(team.sprints.some((sp) => sp.daysOff > 0)).toBe(true);
  });

  it('has an engineering manager and a product manager outside capacity', () => {
    expect(team.members.filter((m) => m.nonContributing)).toHaveLength(2);
  });

  it('dates nothing after today', () => {
    const end = new Date(`${addDays(today, 1)}T00:00:00`).getTime();
    for (const i of s.items) expect(new Date(i.updatedISO!).getTime(), i.key).toBeLessThan(end);
  });

  it('marks every item HTML and local: no baseline, no author', () => {
    for (const i of s.items) {
      expect(i.descriptionFormat).toBe('html');
      expect(i.externalId).toBeNull();
      expect(i.syncedValues).toBeNull();
      expect(i.createdBy).toBeNull();
    }
    const rich = s.items.filter((i) => i.description.includes('<h3>') || i.description.includes('<table>'));
    expect(rich.length).toBeGreaterThanOrEqual(2);
  });

  it('places every item in a sprint of the plan, or none', () => {
    const ids = new Set(team.sprints.map((sp) => sp.id));
    for (const i of s.items) if (i.sprintId !== null) expect(ids.has(i.sprintId)).toBe(true);
  });

  it('draws every build label from the catalog', () => {
    const labels = new Set(s.builds.map((b) => b.label));
    for (const ws of team.workStreams) if (ws.targetBuild) expect(labels.has(ws.targetBuild), ws.name).toBe(true);
    for (const i of s.items) if (i.build) expect(labels.has(i.build), i.key).toBe(true);
    expect(s.builds).toEqual(demoBuilds(today));
  });
});

describe('the stream table', () => {
  it('carries one work stream per row, in table order', () => {
    expect(team.workStreams.map((w) => w.name)).toEqual(DEMO_STREAM_CASES.map((c) => c.name));
  });

  it('places every item in its declared sprint, and only there', () => {
    // Hand-placed items sit on top of the table, so count the table's own items:
    // those without a build of their own, or carrying their stream's.
    const placed = new Set(['Fix decimal rounding on EUR refunds', 'Hotfix: Apple Pay session expiry', 'Backport JWT clock-skew tolerance', 'Card vault key rotation: waiting on HSM vendor', 'App Store review for the SDK sample app', 'Rename payment feature flag', 'Per-tenant rate limiting on the edge', 'SSO login via identity provider']);
    for (const c of DEMO_STREAM_CASES) {
      const mine = itemsOf(c.name).filter((i) => !placed.has(i.subject) && i.sprintId !== null);
      const perSprint = team.sprints.map((sp) => mine.filter((i) => i.sprintId === sp.id).length);
      expect(perSprint, c.name).toEqual([...c.occupancy].map((ch) => (ch === '.' ? 0 : Number(ch))));
    }
  });
});

describe('the scenarios it exists to cover', () => {
  const a = assessStreams(plan, team, s.items, { today });
  const of = (name: string) => a.streams.find((x) => x.ws?.name === name)!;

  it('a stream whose work is split by a real gap', () => {
    const segs = segmentsOfItems(itemsOf('Data Ingestion'), sprintIndex(team.sprints));
    expect(segs).toHaveLength(2);
    expect(segs[1].startIdx).toBeGreaterThan(segs[0].endIdx + 1);
  });

  it('an at-risk stream with work on both sides of its freeze', () => {
    expect(of('Checkout API').forecast.verdict).toBe('at-risk');
    const freeze = plan.buildDeadlines![stream('Checkout API').id].dateISO!;
    const sprintOf = new Map(team.sprints.map((sp) => [sp.id, sp]));
    const mine = itemsOf('Checkout API').filter((i) => i.sprintId);
    expect(mine.some((i) => sprintOf.get(i.sprintId!)!.startISO > freeze)).toBe(true);
    expect(mine.some((i) => sprintOf.get(i.sprintId!)!.endISO < freeze)).toBe(true);
  });

  it('a finished stream that released its engineers', () => {
    expect(of('Search Revamp').forecast.verdict).toBe('complete');
    expect(itemsOf('Search Revamp').every((i) => i.status === 'Complete')).toBe(true);
  });

  it('every runway verdict worth seeing', () => {
    expect(of('API Gateway').runway.verdict).toBe('over-reserved');
    expect(of('Auth & SSO').runway).toMatchObject({ verdict: 'under-planned', alarm: true });
    expect(of('Reporting & Analytics').runway).toMatchObject({ verdict: 'under-planned', alarm: false, alarmMuted: true });
    expect(of('Research Spikes').runway.verdict).toBe('unestimated');
    expect(of('Platform Reserve').runway.verdict).toBe('unplanned');
    expect(of('Webhooks').runway.verdict).toBe('unconfigured');
  });

  it('a stream that missed its target build and tracks the next one in the line', () => {
    expect(plan.buildDeadlines![stream('Beta Carryover').id]).toMatchObject({ build: 'Halcyon 3.0 Beta 2', missed: 'Halcyon 3.0 Beta' });
    expect(itemsOf('Beta Carryover').some((i) => i.status !== 'Complete')).toBe(true);
  });

  it('time-varying contention: overbooked now, inside capacity once the earlier deadlines pass', () => {
    expect(a.contention.overAllocated).toBe(true);
    expect(a.contention.overbooked!.toISO < team.sprints[team.sprints.length - 1].startISO).toBe(true);
    // Mobile SDK aims at 3.1, past 3.0, so it holds its engineer the longest.
    const sdk = plan.buildDeadlines![stream('Mobile SDK').id].dateISO!;
    expect(sdk > plan.buildDeadlines![stream('Checkout API').id].dateISO!).toBe(true);
  });

  it('a muted stream heavy enough to matter, kept out of the capacity maths', () => {
    const muted = stream('Legacy Roll-up');
    expect(muted).toMatchObject({ muted: true, planningState: 'open' });
    expect(itemsOf('Legacy Roll-up').length).toBeGreaterThan(0);
    const counted = team.workStreams.filter((w) => !w.muted && w.name !== 'Search Revamp' && w.name !== 'Platform Reserve' && w.name !== 'Research Spikes');
    expect(a.contention.totalRequired).toBe(counted.reduce((n, w) => n + (w.engineersRequired ?? 0), 0));
  });

  it('a per-stream freeze override earlier than the 3.0 freeze the others aim at', () => {
    const ws = stream('Reporting & Analytics');
    expect(ws.codeFreezeISO! < s.builds.find((b) => b.label === 'Halcyon 3.0')!.freezeISO!).toBe(true);
  });

  it('a single late item, for the timeline bar minimum width', () => {
    const segs = segmentsOfItems(itemsOf('Webhooks'), sprintIndex(team.sprints));
    expect(segs).toEqual([expect.objectContaining({ startIdx: team.sprints.length - 1, endIdx: team.sprints.length - 1 })]);
  });

  it('unassigned items, backlog items with and without a stream, a 0 estimate and a missing one', () => {
    expect(s.items.some((i) => i.workStreamId === null && i.sprintId !== null)).toBe(true);
    const backlog = s.items.filter((i) => i.sprintId === null);
    expect(backlog.some((i) => i.workStreamId === null)).toBe(true);
    expect(backlog.some((i) => i.workStreamId !== null)).toBe(true);
    expect(s.items.some((i) => i.points === 0)).toBe(true);
    expect(s.items.some((i) => i.points === null && i.workStreamId !== stream('Research Spikes').id)).toBe(true);
  });

  it('patch items from the previous build, and items assigned and not', () => {
    expect(s.items.filter((i) => i.build === 'Halcyon 2.8')).toHaveLength(3);
    expect(s.items.some((i) => i.assignedMemberId === null)).toBe(true);
    const nonContributing = new Set(team.members.filter((m) => m.nonContributing).map((m) => m.id));
    expect(s.items.some((i) => i.assignedMemberId && nonContributing.has(i.assignedMemberId))).toBe(false);
  });

  it('rejects nothing silently: every occupancy row spans the calendar', () => {
    for (const c of DEMO_STREAM_CASES) expect(c.occupancy.length, c.name).toBe(team.sprints.length);
  });
});
