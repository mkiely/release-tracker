import type { PortfolioPayload } from '../lib/portfolioSnapshot';
import { fmtLong } from '../lib/dates';
import { Icon } from '../components/Icon';
import { PortfolioTable } from '../components/PortfolioTable';
import styles from './summary.module.css';

/**
 * A portfolio link, drawn with the app's own portfolio table — the payload is the
 * very digests the app's screen renders. A row opens that release's summary when
 * the viewer has it remembered; otherwise it is a plain row, since a portfolio
 * carries figures, not the releases themselves.
 */
export function PortfolioSummaryView({
  portfolio,
  onBack,
  hasSummary,
  onOpenSummary,
}: {
  portfolio: PortfolioPayload;
  onBack: () => void;
  hasSummary: (releaseId: string) => boolean;
  onOpenSummary: (releaseId: string) => void;
}) {
  const n = portfolio.teams.reduce((a, t) => a + t.releases.length, 0);
  return (
    <>
      <button type="button" className={styles.linkBtn} onClick={onBack}>
        {Icon.chevLeft} All summaries
      </button>
      <div className={styles.header}>
        <h1 className="t-title">Portfolio · {portfolio.title}</h1>
        <div className={styles.headerMeta}>
          <span>
            {n} release{n === 1 ? '' : 's'} across {portfolio.teams.length} team{portfolio.teams.length === 1 ? '' : 's'}
          </span>
          <span className={styles.dot}>·</span>
          <span>as of {fmtLong(portfolio.generatedAtISO.slice(0, 10))}</span>
        </div>
      </div>
      <PortfolioTable groups={portfolio.teams} onOpenRelease={onOpenSummary} canOpen={hasSummary} />
      <span className={styles.caption}>
        A point-in-time snapshot; it does not update on its own. Commitment, overbooked sprints and scope growth come from
        what was recorded while each sprint ran — a dash means nothing was. Scope growth counts only work added after a
        stream declared its scope complete. A release opens here when its own summary link has been opened on this device.
      </span>
    </>
  );
}
