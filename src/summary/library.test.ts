// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { SnapshotPayload } from '../lib/planSnapshot';
import { LIBRARY_KEY, PORTFOLIO_LIBRARY_KEY, forgetPortfolio, forgetSummary, getSummary, listPortfolios, listSummaries, rememberPortfolio, rememberSummary } from './library';
import type { PortfolioPayload } from '../lib/portfolioSnapshot';

const snap = (id: string, generatedAtISO: string, name = id): SnapshotPayload =>
  ({
    v: 1,
    summaryId: id,
    generatedAtISO,
    name,
    teamName: null,
    dateRange: '',
    connectorLabel: null,
    contributingMembers: [],
    overall: {
      totalItems: 0,
      totalPts: 0,
      donePts: 0,
      completionPct: 0,
      teamVelocity: 0,
      contributingCount: 0,
      engineersRequiredTotal: 0,
      overAllocated: false,
      runwayAlarmCount: 0,
    },
    capacity: {
      contributingCount: 0,
      totalRequired: 0,
      overAllocated: false,
      scale: 1,
      over: 0,
      headroom: 0,
      remainingSprintCount: 0,
      activeStreams: [],
    },
    velocity: { verdict: 'none', totalPlanned: 0, totalActual: 0, attainmentPct: null, series: [], suggestion: null },
    sprints: [],
    streams: [],
  }) satisfies SnapshotPayload;

describe('summary library', () => {
  beforeEach(() => localStorage.clear());

  it('remembers a snapshot and reads it back', () => {
    rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z'));
    expect(getSummary('rel_a')!.summaryId).toBe('rel_a');
    expect(listSummaries()).toHaveLength(1);
  });

  it('replaces an existing summary in place when the incoming one is fresher', () => {
    rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z', 'old'));
    const stored = rememberSummary(snap('rel_a', '2026-04-25T00:00:00.000Z', 'new'));
    expect(stored.name).toBe('new');
    expect(listSummaries()).toHaveLength(1); // updated in place, not duplicated
    expect(getSummary('rel_a')!.name).toBe('new');
  });

  it('keeps the existing summary when the incoming one is older, and returns it', () => {
    rememberSummary(snap('rel_a', '2026-04-25T00:00:00.000Z', 'newer'));
    const stored = rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z', 'stale'));
    expect(stored.name).toBe('newer'); // stale link still renders the best data we have
    expect(getSummary('rel_a')!.name).toBe('newer');
  });

  it('lists summaries newest-first across releases', () => {
    rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z'));
    rememberSummary(snap('rel_b', '2026-05-01T00:00:00.000Z'));
    rememberSummary(snap('rel_c', '2026-03-10T00:00:00.000Z'));
    expect(listSummaries().map((s) => s.summaryId)).toEqual(['rel_b', 'rel_a', 'rel_c']);
  });

  it('forgets a summary', () => {
    rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z'));
    forgetSummary('rel_a');
    expect(getSummary('rel_a')).toBeNull();
    expect(listSummaries()).toHaveLength(0);
  });

  it('tolerates a corrupt library blob', () => {
    localStorage.setItem(LIBRARY_KEY, '{not json');
    expect(listSummaries()).toEqual([]);
    rememberSummary(snap('rel_a', '2026-04-20T00:00:00.000Z'));
    expect(getSummary('rel_a')).not.toBeNull();
  });
});

describe('portfolio library', () => {
  beforeEach(() => localStorage.clear());
  const port = (id: string, generatedAtISO: string): PortfolioPayload => ({ v: 2, portfolioId: id, generatedAtISO, title: id, plans: [] });

  it('keeps portfolios apart from summaries, newest copy winning', () => {
    rememberPortfolio(port('portfolio:all', '2026-11-01T00:00:00.000Z'));
    rememberPortfolio(port('portfolio:all', '2026-11-18T00:00:00.000Z'));
    rememberPortfolio(port('portfolio:all', '2026-11-05T00:00:00.000Z'));
    expect(listPortfolios().map((p) => p.generatedAtISO)).toEqual(['2026-11-18T00:00:00.000Z']);
    expect(listSummaries()).toEqual([]);
    expect(localStorage.getItem(PORTFOLIO_LIBRARY_KEY)).not.toBeNull();
    forgetPortfolio('portfolio:all');
    expect(listPortfolios()).toEqual([]);
  });
});

describe('portfolio library — v1 entries', () => {
  beforeEach(() => localStorage.clear());
  it('leaves out a remembered v1 portfolio, which today\'s table cannot draw', () => {
    const v1 = { v: 1, portfolioId: 'portfolio:old', generatedAtISO: '2026-11-01T00:00:00.000Z', title: 'old', teams: [] };
    rememberPortfolio(v1 as unknown as PortfolioPayload);
    rememberPortfolio({ v: 2, portfolioId: 'portfolio:all', generatedAtISO: '2026-12-01T00:00:00.000Z', title: 'all', plans: [] });
    expect(listPortfolios().map((p) => p.portfolioId)).toEqual(['portfolio:all']);
  });
});
