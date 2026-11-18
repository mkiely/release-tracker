// A portfolio summary link: every release's digest (lib/portfolio.ts), frozen into
// a URL hash for the standalone viewer — one link for the whole set of teams
// instead of one per release.
//
// Same contract as the release snapshot (lib/releaseSnapshot.ts): outputs only, no
// work items, carried in the hash (`#p=`) so it never reaches a server. It carries
// digests rather than full release snapshots because those don't fit: three demo
// releases' snapshots already come to ~10.5k characters against the 8000 cap. The
// payload is the very PortfolioTeam[] the app's screen renders, which is what lets
// the viewer draw it with the same table.

import { MAX_URL_LENGTH, decodeJson, encodeJson } from './urlCodec';
import type { PortfolioTeam } from './portfolio';

/** Hash-fragment key for an encoded portfolio (`…/summary.html#p=…`). */
export const PORTFOLIO_PARAM = 'p';

/** Payload shape version, so a later change is detectable. */
export const PORTFOLIO_VERSION = 1;

export interface PortfolioPayload {
  v: number;
  /** Durable id for the viewer's library: one per scope ("all", or a team), so a
   *  fresher share of the same scope replaces the remembered copy. */
  portfolioId: string;
  generatedAtISO: string;
  /** "All teams", or the one team's name. */
  title: string;
  teams: PortfolioTeam[];
}

export function buildPortfolio(teams: PortfolioTeam[], opts: { teamId?: string | null; title: string; nowISO?: string }): PortfolioPayload {
  return {
    v: PORTFOLIO_VERSION,
    portfolioId: `portfolio:${opts.teamId ?? 'all'}`,
    generatedAtISO: opts.nowISO ?? new Date().toISOString(),
    title: opts.title,
    teams,
  };
}

export function encodePortfolio(p: PortfolioPayload): Promise<string> {
  return encodeJson(p);
}

/** Decode a `#p=` value; null when malformed or not a portfolio. */
export async function decodePortfolio(encoded: string): Promise<PortfolioPayload | null> {
  const p = await decodeJson<Partial<PortfolioPayload>>(encoded);
  if (
    typeof p !== 'object' || p === null ||
    typeof p.portfolioId !== 'string' || !p.portfolioId.startsWith('portfolio:') ||
    typeof p.generatedAtISO !== 'string' ||
    typeof p.title !== 'string' ||
    !Array.isArray(p.teams)
  ) {
    return null;
  }
  return p as PortfolioPayload;
}

export type PortfolioLinkResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'too-long'; length: number; encoded: string };

/** The viewer URL for a portfolio, or `too-long` with the encoded value (for the
 *  viewer's paste box) rather than a link the address bar would truncate. */
export async function buildPortfolioUrl(payload: PortfolioPayload, base: string): Promise<PortfolioLinkResult> {
  const encoded = await encodePortfolio(payload);
  const url = `${base.replace(/\/+$/, '')}/summary.html#${PORTFOLIO_PARAM}=${encoded}`;
  return url.length > MAX_URL_LENGTH ? { ok: false, reason: 'too-long', length: url.length, encoded } : { ok: true, url };
}
