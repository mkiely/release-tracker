import type { PortfolioViewProps } from '../hooks/usePortfolioView';
import { TopBar } from '../components/AppChrome';
import { Icon } from '../components/Icon';
import { IconButton, PButton, PSelect } from '../components/primitives';
import { PortfolioTable } from '../components/PortfolioTable';
import styles from './PortfolioView.module.css';

/** The portfolio screen: every release, grouped by team, one row each, with the
 *  figures someone reporting up across teams reads first. Pure: everything arrives
 *  digested from lib/portfolio.ts through usePortfolioView. */
export function PortfolioView({ groups, teams, teamId, releaseCount, onBack, onSetTeam, onOpenRelease, onCopySummary }: PortfolioViewProps) {
  return (
    <div className="screen">
      <TopBar
        left={<IconButton icon={Icon.chevLeft} title="Back" onClick={onBack} />}
        title="Portfolio"
        sub={
          <span>
            {releaseCount} release{releaseCount === 1 ? '' : 's'} across {groups.length} team{groups.length === 1 ? '' : 's'}
          </span>
        }
        right={
          <span className={styles.controls}>
            <PSelect aria-label="Team" value={teamId ?? ''} onChange={(e) => onSetTeam(e.target.value || null)}>
              <option value="">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </PSelect>
            <PButton
              sm
              variant="subtle"
              icon={Icon.present}
              onClick={onCopySummary}
              disabled={releaseCount === 0}
              title="Copy a summary link of the portfolio as shown — figures only, no work-item detail"
            >
              Copy summary link
            </PButton>
          </span>
        }
      />
      <div className={styles.body}>
        {groups.length === 0 && <div className={`card dash ${styles.empty}`}>No releases for this team yet.</div>}
        <PortfolioTable groups={groups} onOpenRelease={onOpenRelease} />
        <p className={`t3 ${styles.caption}`}>
          Commitment, overbooked sprints and scope growth come from what was recorded while each sprint ran; a dash means
          nothing was recorded. Scope growth counts only work added after a stream declared its scope complete.
        </p>
      </div>
    </div>
  );
}
