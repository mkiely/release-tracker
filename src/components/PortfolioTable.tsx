import type { CSSProperties } from 'react';
import type { PortfolioTeam, ReleaseDigest } from '../lib/portfolio';
import { ATTENTION_LABEL } from '../lib/portfolio';
import { fmtShort } from '../lib/dates';
import { verdictVars } from './statusVars';
import styles from './PortfolioTable.module.css';

const COLUMNS = ['Release', 'Complete', 'Streams', 'Overbooked', 'Commitment', 'Velocity', 'Scope growth', 'Carry-over · blocked'];

/**
 * The portfolio's body: one table per team, a row per release digest. Shared by the
 * app's Portfolio screen and the summary viewer's portfolio page, which renders the
 * very digests the link carries — so the two can't drift apart. `canOpen` says which
 * rows lead anywhere (every release in the app; in the viewer, only those whose own
 * summary is remembered); the rest render as plain rows.
 */
export function PortfolioTable({
  groups,
  onOpenRelease,
  canOpen = () => true,
}: {
  groups: PortfolioTeam[];
  onOpenRelease?: (releaseId: string) => void;
  canOpen?: (releaseId: string) => boolean;
}) {
  return (
    <>
      {groups.map((g) => (
        <section key={g.teamId} className={styles.team}>
          <h2 className={`t-title ${styles.teamName}`}>{g.teamName ?? 'No team'}</h2>
          <div className={`card ${styles.table}`} role="table" aria-label={`${g.teamName ?? 'No team'} releases`}>
            <div className={`${styles.row} ${styles.head}`} role="row">
              {COLUMNS.map((c) => (
                <span key={c} role="columnheader">
                  {c}
                </span>
              ))}
            </div>
            {g.releases.map((d) => (
              <ReleaseRow
                key={d.releaseId}
                d={d}
                onOpen={onOpenRelease && canOpen(d.releaseId) ? () => onOpenRelease(d.releaseId) : undefined}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function ReleaseRow({ d, onOpen }: { d: ReleaseDigest; onOpen?: () => void }) {
  const dash = <span className="t3">—</span>;
  return (
    <div role="row" className={`${styles.row} ${onOpen ? styles.linked : ''} ${d.finished ? styles.finished : ''}`}>
      <span role="cell" className={styles.releaseCell}>
        {/* Stretched over the row by CSS: the whole row opens the release. */}
        {onOpen ? (
          <button type="button" className={styles.rowLink} onClick={onOpen}>
            {d.name}
          </button>
        ) : (
          <span className={styles.rowName}>{d.name}</span>
        )}
        <span className={`t3 ${styles.meta}`}>
          {d.finished ? 'Finished' : d.activeSprint ?? 'Not started'} · freeze {fmtShort(d.freezeISO)}
        </span>
        {d.attention.length > 0 && (
          <span className={styles.flags}>
            {d.attention.map((a) => (
              <span key={a} className={`tag ${styles.flag}`}>
                {ATTENTION_LABEL[a]}
              </span>
            ))}
          </span>
        )}
      </span>
      <span role="cell" className="mono" title={`${d.donePts} of ${d.totalPts} pts`}>
        {d.completionPct}%
      </span>
      <span role="cell" className={styles.verdicts}>
        {d.streams.map((s, k) => {
          const v = verdictVars(s.verdict);
          return (
            <span
              key={`${s.name}-${k}`}
              className={styles.verdictDot}
              style={{ '--dot': v.dot } as CSSProperties}
              title={`${s.name} — ${v.label}`}
              aria-label={`${s.name}: ${v.label}`}
            />
          );
        })}
        {d.atRisk > 0 && <span className={`mono ${styles.risk}`}>{d.atRisk} at risk</span>}
      </span>
      <span role="cell" className="mono" title={`${d.overbooked.recorded} of the sprints recorded; the rest read from the plan`}>
        {d.overbooked.judged === 0 ? dash : `${d.overbooked.sprints} of ${d.overbooked.judged}`}
        {d.overbookedNow && <span className={styles.risk}> · now</span>}
      </span>
      <span role="cell" className="mono" title={d.commitment.lastSprint ? `Last: ${d.commitment.lastSprint}; mean over ${d.commitment.observed} observed sprints` : 'No ended sprint was observed'}>
        {d.commitment.lastPct === null ? dash : `${d.commitment.lastPct}%`}
        {d.commitment.meanPct !== null && <span className="t3"> · avg {d.commitment.meanPct}%</span>}
      </span>
      <span role="cell" className={`mono ${d.velocity.verdict === 'under' ? styles.risk : ''}`}>
        {d.velocity.pct === null ? dash : `${d.velocity.pct}%`}
      </span>
      <span role="cell" className="mono" title={d.everDeclared ? undefined : 'No stream has declared its scope complete, so nothing can count as growth yet'}>
        {!d.everDeclared ? dash : d.grownPts > 0 ? `+${d.grownPts} pts` : 'none'}
      </span>
      <span role="cell" className="mono">
        <span className={d.chronic > 0 ? styles.risk : ''}>{d.chronic} chronic</span>
        <span className="t3"> · </span>
        <span className={d.blocked.long > 0 ? styles.risk : ''}>{d.blocked.items} blocked</span>
      </span>
    </div>
  );
}
