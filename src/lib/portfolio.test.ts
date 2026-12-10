import { selPlans } from '../store/selectors';
import { describe, expect, it } from 'vitest';
import { portfolio, planDigest } from './portfolio';
import { seed } from './seed';
import { todayISO } from './dates';
import { stampSprints } from '../store/migrate';
import { aPlan, aSprint, aState, aStream, aTeam, aTeamOf, anItem } from '../test/factories';

describe('planDigest — agrees with the plan screens', () => {
  const today = todayISO();
  const s = stampSprints(seed(), today);
  const digestOf = (id: string) => {
    const r = selPlans(s).find((x) => x.id === id)!;
    return planDigest(r, s.teams.find((t) => t.id === r.id), s.items.filter((i) => i.teamId === id), today);
  };

  it('Nexus: the figures the History, Whole plan and Capacity tabs show', () => {
    const d = digestOf('team_integrations');
    expect(d.grownPts).toBe(8);
    expect(d.everDeclared).toBe(true);
    expect(d.chronic).toBe(1);
    expect(d.overbooked).toEqual({ sprints: 6, judged: 8, recorded: 6 });
    expect(d.overbookedNow).toBe(true);
    expect(d.streams.find((x) => x.name === 'Data Ingestion')!.verdict).toBe('at-risk');
    expect(d.attention).toEqual(expect.arrayContaining(['at-risk', 'overbooked', 'chronic-carry-over', 'grew']));
    expect(d.activeSprint).toBe('Load Testing & Hardening');
    expect(d.finished).toBe(false);
  });

  it('commitment: last observed sprint and a points-weighted mean', () => {
    const d = digestOf('team_integrations');
    expect(d.commitment).toMatchObject({ lastSprint: 'Integration & Testing', lastPct: 87, observed: 5 });
    // (39 + 50 + 46 + 39 + 34) kept of (39 + 50 + 46 + 44 + 39) committed.
    expect(d.commitment.meanPct).toBe(Math.round((208 / 218) * 100));
  });

  it('a plan nothing observed says so with nulls, not zeros', () => {
    const r = aPlan();
    const d = planDigest(r, aTeamOf(3, 30), [anItem()], '2026-06-01');
    expect(d.commitment).toEqual({ lastPct: null, lastSprint: null, meanPct: null, observed: 0 });
    expect(d.everDeclared).toBe(false);
  });

  it('leaves muted streams out of the streams and the headline', () => {
    const r = aPlan({ workStreams: [aStream({ id: 'ws1' }), aStream({ id: 'ws2', name: 'Old', muted: true })] });
    const d = planDigest(r, aTeamOf(3, 30), [anItem({ workStreamId: 'ws1', points: 3 }), anItem({ workStreamId: 'ws2', points: 50 })], '2026-04-20');
    expect(d.streams.map((x) => x.name)).toEqual(['API']);
    expect(d.totalPts).toBe(3);
  });
});

describe('portfolio', () => {
  // One plan per team now (schema v34): each team's own calendar, digested once.
  const plan = (id: string, name: string, end: string) =>
    aTeam({ id, name, sprints: [aSprint({ id: `${id}_sp`, startISO: '2026-04-13', endISO: end })] });
  const state = () =>
    aState({
      teams: [
        plan('tA', 'Alpha', '2026-06-15'),
        plan('tB', 'Beta', '2026-06-30'),
        // A roster made on the Teams screen and never connected: nothing to digest.
        aTeam({ id: 'tC', name: 'Gamma', sprints: [], workStreams: [] }),
      ],
    });

  it("lists each team with a plan once, in the store's order, leaving bare rosters out", () => {
    const p = portfolio(state(), '2026-05-01');
    expect(p.map((d) => [d.teamId, d.name])).toEqual([['tA', 'Alpha'], ['tB', 'Beta']]);
  });

  it('narrows to one team', () => {
    expect(portfolio(state(), '2026-05-01', 'tB').map((d) => d.name)).toEqual(['Beta']);
  });

  it('lists a team with nothing scheduled ahead after the live ones', () => {
    expect(portfolio(state(), '2026-06-20').map((d) => [d.name, d.finished])).toEqual([['Beta', false], ['Alpha', true]]);
  });
});

describe('planDigest — missed target', () => {
  it('flags a plan with an open stream past its target build, but not a muted one', () => {
    const missed = { dateISO: '2026-05-10', build: '264.3', missed: '264.2' };
    const plan = (muted: boolean) =>
      aPlan({ workStreams: [aStream({ id: 'ws1', targetBuild: '264.2', muted })], buildDeadlines: { ws1: missed } });
    const items = [anItem({ workStreamId: 'ws1', sprintId: 'sp1', points: 3 })];
    expect(planDigest(plan(false), aTeamOf(3, 30), items, '2026-04-20').attention).toContain('missed-target');
    expect(planDigest(plan(true), aTeamOf(3, 30), items, '2026-04-20').attention).not.toContain('missed-target');
  });
});

describe('portfolio — build deadlines', () => {
  it('resolves each plan against the build catalog, as the plan screens do', () => {
    const team = aTeam({ workStreams: [aStream({ id: 'ws1', targetBuild: '264.2' })] });
    const state = aState({
      teams: [team],
      items: [anItem({ teamId: team.id, workStreamId: 'ws1', sprintId: 'sp1', points: 3 })],
      builds: [
        { externalId: null, label: '264.2', freezeISO: '2026-04-15', retired: false },
        { externalId: null, label: '264.3', freezeISO: '2026-05-08', retired: false },
      ],
    });
    const [digest] = portfolio(state, '2026-04-20');
    expect(digest.attention).toContain('missed-target');
  });
});
