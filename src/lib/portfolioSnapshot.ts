// A portfolio summary link: every team's plan digest (lib/portfolio.ts), frozen
// into a URL hash for the standalone viewer — one link for the whole set of teams
// instead of one summary per team.
//
// Same contract as the plan summary (lib/planSnapshot.ts): outputs only, no work
// items, carried in the hash (`#p=`) so it never reaches a server. It carries
// digests rather than full summaries because those don't fit: three demo teams'
// summaries already come to ~10.5k characters against the 8000 cap. The payload is
// the very PlanDigest[] the app's screen renders, which is what lets the viewer
// draw it with the same table.

import { MAX_URL_LENGTH, decodeJson, encodeJson } from './urlCodec';
import type { PlanDigest } from './portfolio';

/** Hash-fragment key for an encoded portfolio (`…/summary.html#p=…`). */
export const PORTFOLIO_PARAM = 'p';

/** Payload shape version, so a later change is detectable. v2: one digest per team
 *  (`plans`) in place of v1's release digests grouped by team (`teams`). v1 links
 *  no longer open, in line with the codec's no-legacy policy (lib/urlCodec). */
export const PORTFOLIO_VERSION = 2;

export interface PortfolioPayload {
  v: number;
  /** Durable id for the viewer's library: one per scope ("all", or a team), so a
   *  fresher share of the same scope replaces the remembered copy. */
  portfolioId: string;
  generatedAtISO: string;
  /** "All teams", or the one team's name. */
  title: string;
  plans: PlanDigest[];
}

export function buildPortfolio(plans: PlanDigest[], opts: { teamId?: string | null; title: string; nowISO?: string }): PortfolioPayload {
  return {
    v: PORTFOLIO_VERSION,
    portfolioId: `portfolio:${opts.teamId ?? 'all'}`,
    generatedAtISO: opts.nowISO ?? new Date().toISOString(),
    title: opts.title,
    plans,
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
    p.v !== PORTFOLIO_VERSION ||
    !Array.isArray(p.plans)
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
