// The plan's freezes and the streams each one closes. A team has no plan-wide
// freeze (schema v36): every deadline is a stream's, through the build it aims at or
// its own override, so the only honest listing is by freeze. The header readout can
// only name the next one; this names them all.

import type { FreezeGroup } from '../../lib/derive';
import { fmtShort } from '../../lib/dates';
import { Icon } from '../Icon';
import styles from './FreezeList.module.css';

export function FreezeList({
  label,
  groups,
  today,
  onOpenStream,
}: {
  label: string;
  groups: FreezeGroup[];
  today: string;
  onOpenStream: (wsId: string) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <div className={`card ${styles.list}`}>
      <span className={`tag ${styles.label}`}>{label}</span>
      {groups.map((g) => (
        <div key={g.build ?? `own:${g.dateISO}`} className={styles.group}>
          <div className={styles.head}>
            <span className={styles.flake}>{Icon.snowflake}</span>
            <span className={styles.name}>{g.build ?? (g.streams.length === 1 ? 'Own deadline' : 'Own deadlines')}</span>
            <span className={`mono ${styles.date}`}>{fmtShort(g.dateISO)}</span>
            <span className={styles.rel}>{g.dateISO < today ? 'frozen' : 'ahead'}</span>
          </div>
          {g.streams.map((d) => (
            <button
              key={d.id}
              type="button"
              className={styles.row}
              onClick={() => onOpenStream(d.id)}
              title={`Edit ${d.name} — its target is the connector's; its override is set here`}
            >
              <span className={styles.stream}>{d.name}</span>
              {d.source.startsWith('missed') && <span className={styles.rel}>{d.source}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
