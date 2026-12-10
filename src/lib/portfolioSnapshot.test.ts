import { selPlans } from '../store/selectors';
import { describe, expect, it } from 'vitest';
import { buildPortfolio, buildPortfolioUrl, decodePortfolio, encodePortfolio } from './portfolioSnapshot';
import { buildSnapshot, decodeSnapshot, encodeSnapshot } from './planSnapshot';
import { portfolio } from './portfolio';
import { MAX_URL_LENGTH, encodeJson } from './urlCodec';
import { seed } from './seed';
import { stampSprints } from '../store/migrate';

const state = () => stampSprints(seed());

describe('portfolio link', () => {
  it('round-trips the digests the app renders', async () => {
    const p = buildPortfolio(portfolio(state()), { title: 'All teams', nowISO: '2026-11-18T00:00:00.000Z' });
    expect(await decodePortfolio(await encodePortfolio(p))).toEqual(p);
    expect(p.portfolioId).toBe('portfolio:all');
  });

  it('scopes its id to the team, so a fresher share of the same team replaces it', () => {
    const s = state();
    const teamId = s.teams[0].id;
    expect(buildPortfolio(portfolio(s, undefined, teamId), { teamId, title: s.teams[0].name }).portfolioId).toBe(`portfolio:${teamId}`);
  });

  it('carries no item key or subject — figures only', () => {
    const s = state();
    const json = JSON.stringify(buildPortfolio(portfolio(s), { title: 'All teams' }));
    for (const i of s.items) {
      expect(json).not.toContain(`"${i.key}"`);
      expect(json).not.toContain(i.subject);
    }
  });

  it('is never mistaken for a team summary, or the reverse', async () => {
    const s = state();
    const p = await encodePortfolio(buildPortfolio(portfolio(s), { title: 'All teams' }));
    const r = selPlans(s)[0];
    const snap = await encodeSnapshot(buildSnapshot(r, s.teams.find((t) => t.id === r.id), s.items.filter((i) => i.teamId === r.id)));
    expect(await decodeSnapshot(p)).toBeNull();
    expect(await decodePortfolio(snap)).toBeNull();
  });

  it('keeps the demo portfolio well inside the URL budget', async () => {
    const res = await buildPortfolioUrl(buildPortfolio(portfolio(state()), { title: 'All teams' }), 'https://x.example');
    expect(res.ok && res.url.length < MAX_URL_LENGTH / 2).toBe(true);
  });

  it('no longer opens a v1 link (release digests grouped by team)', async () => {
    const v1 = await encodeJson({ v: 1, portfolioId: 'portfolio:all', generatedAtISO: '2026-11-01T00:00:00.000Z', title: 'All teams', teams: [] });
    expect(await decodePortfolio(v1)).toBeNull();
  });
});
