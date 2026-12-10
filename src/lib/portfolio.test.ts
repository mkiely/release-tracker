import { selPlans } from '../store/selectors';
import { describe, expect, it } from 'vitest';
import { portfolio, planDigest } from './portfolio';
import { DEMO_TEAM_ID, seed } from './seed';
import { addDays, todayISO } from './dates';
import { planOf } from './plan';
import { stampSprints } from '../store/migrate';
import { aPlan, aSprint, aState, aStream, aTeam, aTeamOf, anItem } from '../test/factories';

describe('planDigest — agrees with the plan screens', () => {
  const today = todayISO();
  const s = stampSprints(seed(), today);
  const digestOf = (id: string) => {
    const r = selPlans(s).find((x) => x.id === id)!;
    return planDigest(r, s.teams.find((t) => t.id === r.id), s.items.filter((i) => i.teamId === id), today);
  };

  it('the figures the History, Whole plan and Capacity tabs show', () => {
    const d = digestOf(DEMO_TEAM_ID);
    expect(d.grownPts).toBe(18);
    expect(d.everDeclared).toBe(true);
    expect(d.chronic).toBe(1);
    expect(d.overbooked).toEqual({ sprints: 3, judged: 12, recorded: 7 });
    expect(d.overbookedNow).toBe(true);
    expect(d.blocked).toEqual({ items: 2, long: 1 });
    expect(d.streams.filter((x) => x.verdict === 'at-risk').map((x) => x.name)).toEqual(['Checkout API', 'Mobile SDK']);
    expect(d.streams.map((x) => x.name)).not.toContain('Legacy Roll-up'); // muted
    expect(d.attention).toEqual(expect.arrayContaining(['at-risk', 'missed-target', 'overbooked', 'chronic-carry-over', 'long-blocked', 'grew']));
    expect(d.activeSprint).toBe('Sprint 7');
    expect(d.finished).toBe(false);
  });

  it('reads the same on any day of the week, because the seed snaps to Monday', () => {
    const on = (day: string) => {
      const st = stampSprints(seed(day), day);
      const d = planDigest(planOf(st.teams[0], day, st.builds), st.teams[0], st.items, day);
      return { ...d, endISO: null, freezeISO: null };
    };
    const monday = on('2027-03-01');
    for (let k = 1; k < 7; k++) expect(on(addDays('2027-03-01', k))).toEqual(monday);
  });

  it('commitment: last observed sprint and a points-weighted mean', () => {
    const d = digestOf(DEMO_TEAM_ID);
    expect(d.commitment).toEqual({ lastSprint: 'Sprint 6', lastPct: 74, meanPct: 89, observed: 6 });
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
