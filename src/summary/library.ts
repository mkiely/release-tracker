// The standalone viewer's local library of remembered links.
//
// Every snapshot the viewer opens is saved here, keyed by its durable id — a release
// summary by `summaryId` (= the source release's id), a portfolio by `portfolioId`
// (one per scope). A fresher share of the same thing replaces the remembered copy in
// place (upsert-if-newer by generatedAtISO) rather than piling up stale duplicates.
// This store is deliberately separate from the main app's release store — the viewer
// knows nothing about connectors, teams, or work items, only frozen snapshots.

import type { SnapshotPayload } from '../lib/planSnapshot';
import type { PortfolioPayload } from '../lib/portfolioSnapshot';
import { readLocal, writeLocal } from '../store/local';

/** localStorage key for the remembered-summaries map. Namespaced apart from the
 *  app's own state so the two never collide even when served same-origin. */
export const LIBRARY_KEY = 'release-tracker:summaries';
/** The remembered-portfolios map, kept beside the summaries rather than in them so
 *  neither kind needs a discriminator to be read back. */
export const PORTFOLIO_LIBRARY_KEY = 'release-tracker:portfolios';

/** One keyed, upsert-if-newer store over a localStorage key — the shape both kinds
 *  of remembered link share. */
function keyedLibrary<T extends { generatedAtISO: string }>(key: string, idOf: (t: T) => string) {
  const read = (): Record<string, T> => {
    try {
      const raw = readLocal(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
    } catch {
      return {};
    }
  };
  // On quota or unavailable storage the viewer still works for the current link,
  // it just won't remember. Nothing to recover here.
  const write = (lib: Record<string, T>) => writeLocal(key, JSON.stringify(lib));
  return {
    /** All remembered, newest first. */
    list: (): T[] => Object.values(read()).sort((a, b) => (a.generatedAtISO < b.generatedAtISO ? 1 : -1)),
    get: (id: string): T | null => read()[id] ?? null,
    /** Keep the fresher of `item` and any existing copy; return the copy now stored. */
    remember: (item: T): T => {
      const lib = read();
      const existing = lib[idOf(item)];
      if (existing && existing.generatedAtISO >= item.generatedAtISO) return existing;
      lib[idOf(item)] = item;
      write(lib);
      return item;
    },
    forget: (id: string): void => {
      const lib = read();
      if (!(id in lib)) return;
      delete lib[id];
      write(lib);
    },
  };
}

const summaries = keyedLibrary<SnapshotPayload>(LIBRARY_KEY, (s) => s.summaryId);
const portfolios = keyedLibrary<PortfolioPayload>(PORTFOLIO_LIBRARY_KEY, (p) => p.portfolioId);

/** All remembered summaries, newest snapshot first. */
export const listSummaries = summaries.list;
/** One remembered summary by id, or null. */
export const getSummary = summaries.get;
/**
 * Remember a snapshot, keeping the fresher of it and any existing copy for the same
 * release. Returns the copy now stored (the incoming one when it won or there was
 * none; the existing one when it was already newer) so callers can render the best
 * available data even if the link they followed was stale.
 */
export const rememberSummary = summaries.remember;
/** Forget one remembered summary. No-op if it isn't stored. */
export const forgetSummary = summaries.forget;

/** Remembered portfolios, newest first. A v1 portfolio (release digests grouped by
 *  team) has no `plans` and can't be drawn by today's table, so it is left out —
 *  its link no longer opens either, and a fresh share of the same scope replaces it. */
export const listPortfolios = (): PortfolioPayload[] => portfolios.list().filter((p) => Array.isArray(p.plans));
export const rememberPortfolio = portfolios.remember;
export const forgetPortfolio = portfolios.forget;
