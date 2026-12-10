// The "copy summary link" action for a team's plan. Unlike the connector share link
// (useSharePlanLink), this works for EVERY plan — the summary is a self-contained,
// frozen analysis with no connector dependency.

import type { Plan } from '../types';
import { buildSnapshotUrl } from '../lib/planSnapshot';
import { buildPortfolio, buildPortfolioUrl } from '../lib/portfolioSnapshot';
import type { PlanDigest } from '../lib/portfolio';
import { copyTextLazy } from '../lib/copyLink';
import { connectorLabel } from '../sync/client';
import { selTeam, useStore } from '../store/store';
import { useApp } from '../app-context';
import { HistoryWindowStore } from '../store/historyWindow';

/**
 * Runtime config the host may inject into the served page, so a single prebuilt,
 * connector-agnostic `dist/` can be pointed at any viewer host without a rebuild.
 * work-truck sets this from a serve-time flag (e.g. `--summary-base=…`), typically via
 * an inline script in the served `index.html`:
 *
 *   <script>window.__RELEASE_TRACKER__ = { summaryBase: "https://org.github.io/repo" }</script>
 *
 * How the global gets set (inline script, a `config.js` loaded before the bundle, a
 * templated placeholder) is the host's choice — the app only reads it.
 */
interface RuntimeConfig {
  summaryBase?: string;
}

function runtimeConfig(): RuntimeConfig | undefined {
  return (globalThis as typeof globalThis & { __RELEASE_TRACKER__?: RuntimeConfig }).__RELEASE_TRACKER__;
}

/**
 * Base URL the standalone summary viewer is published at, resolved in priority order:
 *   1. runtime config injected by the host at serve time (window.__RELEASE_TRACKER__.summaryBase),
 *   2. the build-time VITE_SUMMARY_BASE (baked deploys),
 *   3. the current origin (dev / same-origin).
 * Runtime wins so the value is a deployment concern, not a build constant.
 */
function summaryBase(): string {
  const runtime = runtimeConfig()?.summaryBase?.trim();
  const built = (import.meta.env.VITE_SUMMARY_BASE as string | undefined)?.trim();
  return runtime || built || window.location.origin;
}

/**
 * Returns a copy-summary-link action for a release. Always available.
 *
 * `visibleStreamIds` mirrors the release view's active stream facets (build +
 * connector-declared) so the summary respects the same filter the Export TSV action
 * does — pass it when facets are active, omit for the full release.
 */
export function useSummaryLink(release: Plan, visibleStreamIds?: ReadonlySet<string> | null): () => void {
  const { notify } = useApp();
  const st = useStore();
  const team = selTeam(st, release.id);

  return async () => {
    const items = st.items.filter((i) => i.teamId === release.id);
    const label = release.connector ? connectorLabel(release.connector.type) : null;
    // Deliberately NOT awaited here: building the snapshot deflates it, and awaiting
    // that before touching the clipboard spends the click's user activation, which is
    // what made this action report success over an untouched clipboard. copyTextLazy
    // issues the write now and lets the browser wait on the payload. See copyLink.ts.
    // The summary covers the work in flight; past the link cap, the plan screen's
    // window — read at click time, since a preference needn't re-render this hook.
    const built = buildSnapshotUrl(release, team, items, summaryBase(), {
      connectorLabel: label,
      visibleStreamIds,
      keepEnded: HistoryWindowStore.get(),
    });
    // Both outcomes copy something, so the clipboard write doesn't need the verdict
    // first — only the toast does.
    const copied = await copyTextLazy(built.then((r) => (r.ok ? r.url : r.encoded)));
    // A build that throws must say so. copyTextLazy already turned the rejection into
    // "nothing copied"; awaiting `built` bare would rethrow into an unhandled rejection
    // and the click would end in silence — no link, no toast — which is exactly how a
    // derivation bug once hid behind this menu.
    let result: Awaited<typeof built>;
    try {
      result = await built;
    } catch (err) {
      console.error('[summary] could not build the summary link', err);
      notify(`Couldn’t build the summary link: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    if (!result.ok) {
      // Too long for the address bar — the raw encoded value goes instead. The viewer's
      // "Load from a link" box accepts a bare encoded value, so the recipient pastes it
      // there rather than opening a (truncatable) link.
      notify(
        copied
          ? 'Summary too large for a link — encoded value copied. Open summary.html and paste it into “Load from a link”.'
          : 'Summary too large for a link, and the clipboard couldn’t be written. Check the browser’s clipboard permission for this site.',
      );
      return;
    }
    if (!copied) {
      notify('Couldn’t write to the clipboard — check the browser’s clipboard permission for this site.');
      return;
    }
    const scoped = visibleStreamIds ? ` · ${visibleStreamIds.size} stream${visibleStreamIds.size === 1 ? '' : 's'}` : '';
    notify(`Summary link copied — a frozen, read-only view with no work-item detail${scoped}`);
  };
}

/**
 * Returns a copy-portfolio-summary-link action: the digests as shown (all teams, or
 * the one `teamId` names) frozen into one viewer link. Same clipboard discipline as
 * useSummaryLink — the write is issued inside the click's activation — and the same
 * rule that a failure is said out loud.
 */
export function usePortfolioLink(plans: PlanDigest[], teamId: string | null, title: string): () => void {
  const { notify } = useApp();
  return async () => {
    const built = buildPortfolioUrl(buildPortfolio(plans, { teamId, title }), summaryBase());
    const copied = await copyTextLazy(built.then((r) => (r.ok ? r.url : r.encoded)));
    let result: Awaited<typeof built>;
    try {
      result = await built;
    } catch (err) {
      console.error('[summary] could not build the portfolio link', err);
      notify(`Couldn’t build the portfolio link: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (!result.ok) {
      notify(
        copied
          ? 'Portfolio too large for a link — encoded value copied. Open summary.html and paste it into “Load from a link”, or narrow it to one team.'
          : 'Portfolio too large for a link, and the clipboard couldn’t be written. Narrow it to one team and try again.',
      );
      return;
    }
    if (!copied) {
      notify('Couldn’t write to the clipboard — check the browser’s clipboard permission for this site.');
      return;
    }
    const n = plans.length;
    notify(`Portfolio summary link copied — ${n} team${n === 1 ? '' : 's'}, figures only, no work-item detail`);
  };
}
