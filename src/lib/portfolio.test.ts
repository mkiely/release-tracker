import { describe, expect, it } from 'vitest';
import { portfolio, releaseDigest } from './portfolio';
import { seed } from './seed';
import { todayISO } from './dates';
import { stampSprints } from '../store/migrate';
import { aRelease, aSprint, aState, aStream, aTeam, aTeamOf, anItem } from '../test/factories';

describe('releaseDigest — agrees with the release screens', () => {
  const today = todayISO();
  const s = stampSprints(seed(), today);
  const digestOf = (id: string) => {
    const r = s.releases.find((x) => x.id === id)!;
    return releaseDigest(r, s.teams.find((t) => t.id === r.teamId), s.items.filter((i) => i.releaseId === id), today);
  };

  it('Nexus: the figures the History, Whole release and Capacity tabs show', () => {
    const d = digestOf('rel_nexus');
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
    const d = digestOf('rel_nexus');
    expect(d.commitment).toMatchObject({ lastSprint: 'Integration & Testing', lastPct: 87, observed: 5 });
    // (39 + 50 + 46 + 39 + 34) kept of (39 + 50 + 46 + 44 + 39) committed.
    expect(d.commitment.meanPct).toBe(Math.round((208 / 218) * 100));
  });

  it('a release nothing observed says so with nulls, not zeros', () => {
    const r = aRelease();
    const d = releaseDigest(r, aTeamOf(3, 30), [anItem()], '2026-06-01');
    expect(d.commitment).toEqual({ lastPct: null, lastSprint: null, meanPct: null, observed: 0 });
    expect(d.everDeclared).toBe(false);
  });

  it('leaves muted streams out of the streams and the headline', () => {
    const r = aRelease({ workStreams: [aStream({ id: 'ws1' }), aStream({ id: 'ws2', name: 'Old', muted: true })] });
    const d = releaseDigest(r, aTeamOf(3, 30), [anItem({ workStreamId: 'ws1', points: 3 }), anItem({ workStreamId: 'ws2', points: 50 })], '2026-04-20');
    expect(d.streams.map((x) => x.name)).toEqual(['API']);
    expect(d.totalPts).toBe(3);
  });
});

describe('portfolio', () => {
  const live = (id: string, teamId: string, end: string) =>
    aRelease({ id, name: id, teamId, sprints: [aSprint({ id: `${id}_sp`, startISO: '2026-04-13', endISO: end })] });
  const state = () =>
    aState({
      teams: [aTeam({ id: 'tA', name: 'Alpha' }), aTeam({ id: 'tB', name: 'Beta' })],
      releases: [live('b1', 'tB', '2026-06-30'), live('a2', 'tA', '2026-07-31'), live('a1', 'tA', '2026-06-15'), live('aOld', 'tA', '2026-03-01')],
    });

  it("groups by team in the store's order; live releases soonest-ending first, finished last", () => {
    const p = portfolio(state(), '2026-05-01');
    expect(p.map((g) => g.teamName)).toEqual(['Alpha', 'Beta']);
    expect(p[0].releases.map((d) => d.name)).toEqual(['a1', 'a2', 'aOld']);
  });

  it('narrows to one team', () => {
    expect(portfolio(state(), '2026-05-01', 'tB').map((g) => g.teamName)).toEqual(['Beta']);
  });
});
