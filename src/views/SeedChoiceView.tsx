import type { SeedChoiceViewProps, SeedOption } from '../hooks/useSeedChoiceView';
import { Brand, TopBar } from '../components/AppChrome';
import { PButton } from '../components/primitives';
import styles from './SeedChoiceView.module.css';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function OptionMeta({ o }: { o: SeedOption }) {
  return (
    <span className={`${styles.optionMeta} t3`}>
      {o.dates && <span>{o.dates}</span>}
      <span>{plural(o.sprintCount, 'sprint')}</span>
      <span>{plural(o.itemCount, 'item')}</span>
      <span>{o.observedCount ? `history for ${plural(o.observedCount, 'sprint')}` : 'no recorded history'}</span>
      {o.connLabel && <span>{o.connLabel}</span>}
    </span>
  );
}

/**
 * The one-time move to team-owned plans: for each team that has more than one
 * release, pick the one its plan continues from. Releases not picked leave the app;
 * a raw copy of the old data is kept (storage.ts `LEGACY_V33_KEY`), which the note
 * says so the choice isn't read as a deletion with no way back.
 */
export function SeedChoiceView({ groups, onPick, onConfirm }: SeedChoiceViewProps) {
  return (
    <div className="screen">
      <TopBar left={<Brand />} title={null} />
      <div className={styles.body}>
        <div className={styles.column}>
          <h1 className={styles.heading}>Each team now has one plan</h1>
          <p className={`${styles.intro} t2`}>
            A team's sprints and work streams now continue from one release to the next instead of starting again.
            Choose the release each team's plan continues from. Its sprints, work streams, items and recorded history
            move over; any of its streams still open in the other releases return on the team's next sync, without
            their history.
          </p>
          {groups.map((g) => (
            <fieldset key={g.key} className={`card ${styles.group}`}>
              <legend className={styles.groupTitle}>
                {g.title}
                {g.newTeam && <span className="t3"> · becomes a team</span>}
              </legend>
              {g.options.map((o) => (
                <label key={o.id} className={styles.option}>
                  <input
                    className={styles.radio}
                    type="radio"
                    name={g.key}
                    checked={g.selectedId === o.id}
                    onChange={() => onPick(g.key, o.id)}
                  />
                  <span className={`${styles.optionName} ink`}>{o.name}</span>
                  <OptionMeta o={o} />
                </label>
              ))}
            </fieldset>
          ))}
          <p className={`${styles.note} t3`}>
            The releases you don't choose leave the app. A copy of everything as it was is kept in this browser (and in
            the backup, if it's running), so nothing is lost for good.
          </p>
          <div className={styles.actions}>
            <PButton onClick={onConfirm}>Continue</PButton>
          </div>
        </div>
      </div>
    </div>
  );
}
