import type { ReleaseViewProps } from '../hooks/usePlanView';
import { HistoryFoldBar } from '../components/Fold';
import { fmtShort, fmtSpan } from '../lib/dates';
import { SegBar, EventBadge, StatusPill } from '../components/Badges';
import { EmptyState } from '../components/EmptyState';
import { TeamChrome } from '../components/TeamChrome';
import { Sparkline, CompletionRing } from '../components/Trend';
import { useScrollActiveIntoView } from '../hooks/useScrollActiveIntoView';
import styles from './PlanTable.module.css';

function F3SprintRow({
  row,
  isPast,
  rowRef,
  onNavigate,
  onNavigateToStream,
  onNavigateToUnassigned,
  onOpenEvent,
}: {
  row: ReleaseViewProps['sprintRows'][0];
  isPast: boolean;
  rowRef?: React.Ref<HTMLDivElement>;
  onNavigate: () => void;
  onNavigateToStream: (wsId: string) => void;
  onNavigateToUnassigned: () => void;
  onOpenEvent: (eventId: string) => void;
}) {
  const { sprint: sp, sprintIndex, isActive, vel, donePts, itemCount, events, lane } = row;

  return (
    <div
      ref={rowRef}
      className={[styles.row, isActive && styles.rowActive].filter(Boolean).join(' ')}
      onClick={onNavigate}
    >
      <div className={[styles.rowLeft, isActive && styles.rowActiveLeft].filter(Boolean).join(' ')}>
        {isActive && <span className={styles.activeBadge}>Active</span>}
        <span className={[styles.sprintName, isPast && styles.sprintNamePast].filter(Boolean).join(' ')}>
          {sp.name}
        </span>
        <div className={styles.rowMeta}>
          <span>{fmtShort(sp.startISO)} – {fmtShort(sp.endISO)}</span>
          <span className={styles.metaDot}>·</span>
          <span>{vel} pts cap</span>
          <span className={styles.metaDot}>·</span>
          <span>{itemCount} item{itemCount !== 1 ? 's' : ''}</span>
          {isPast && (
            <>
              <span className={styles.metaDot}>·</span>
              <StatusPill
                status="Complete"
                sm
                label={`${donePts}/${vel} pts done`}
                title="Points completed vs. this sprint's planned velocity"
              />
            </>
          )}
          {events.map((e) => (
            // The 360px left column fits ~30 characters beside the date — enough for a
            // stream freeze chip ("SDK & Developer Tools freeze") to read whole.
            <EventBadge key={e.id} date={fmtSpan(e.startISO, e.endISO)} max={30} critical={e.critical} importance={e.importance} onClick={() => onOpenEvent(e.id)}>
              {e.label}
            </EventBadge>
          ))}
        </div>
      </div>
      <div className={styles.rowRight}>
        {lane.length === 0 ? (
          <span className={styles.noItems}>No work items</span>
        ) : (() => {
          const total = lane.reduce((s, e) => s + e.n, 0);
          return lane.map((e) => {
            const isUnassigned = e.ws === null;
            const pct = total > 0 ? (e.n / total) * 100 : 100;
            return (
              <div key={e.ws ? e.ws.id : '__unassigned__'} className={styles.trackRow}>
                <span
                  className={[
                    styles.trackLabel,
                    styles.trackLabelClickable,
                    isUnassigned && styles.trackLabelUnassigned,
                  ].filter(Boolean).join(' ')}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (isUnassigned) onNavigateToUnassigned();
                    else onNavigateToStream(e.ws!.id);
                  }}
                >
                  {e.ws ? e.ws.name : 'Unassigned'}
                </span>
                <div className={styles.trackBar}>
                  <div className={styles.trackFill} style={{ flexBasis: `${pct}%` }}>
                    <SegBar segs={e.segs} height={6} radius={3} />
                  </div>
                  <div className={styles.trackEnd}>
                    <div className={styles.trackMeta}>
                      {[{ n: e.points, label: 'pts' }, ...e.types].map((s, i) => (
                        <span key={s.label} className={styles.trackStat}>
                          {i > 0 && <span className={styles.trackDivider} aria-hidden="true" />}
                          <span className={styles.trackStatN}>{s.n}</span> {s.label}
                        </span>
                      ))}
                    </div>
                    <Sparkline series={e.series} activeIndex={sprintIndex} />
                    <CompletionRing done={e.done} total={e.n} />
                  </div>
                </div>
              </div>
            );
          });
        })()}
      </div>
    </div>
  );
}

/** The release plan as a table, indexed by sprint: one dense row per sprint with
 *  a per-stream track showing status split, points, type tallies and trend. */
export function PlanTable(props: ReleaseViewProps) {
  const { release: r, sprintRows, historyRows, history, onNavigateToSprint, onNavigateToStream, onNavigateToUnassigned, onOpenEvent } = props;
  const activeRowRef = useScrollActiveIntoView<HTMLDivElement>();

  return (
    <TeamChrome {...props}>
      <div className={styles.body}>
        {r.sprints.length === 0 ? (
          <EmptyState style={{ margin: 24 }}>
            {r.connector ? 'No sprints yet. Run a sync to populate the plan.' : 'No sprints configured.'}
          </EmptyState>
        ) : (
          <>
            {history && (
              <HistoryFoldBar history={history} flush>
                {historyRows.map((row) => (
                  <F3SprintRow
                    key={row.sprint.id}
                    row={row}
                    isPast={row.isPast}
                    onNavigate={() => onNavigateToSprint(row.sprint.id)}
                    onNavigateToStream={onNavigateToStream}
                    onNavigateToUnassigned={onNavigateToUnassigned}
                    onOpenEvent={onOpenEvent}
                  />
                ))}
              </HistoryFoldBar>
            )}
            {sprintRows.map((row) => (
              <F3SprintRow
                key={row.sprint.id}
                row={row}
                rowRef={row.isActive ? activeRowRef : undefined}
                isPast={row.isPast}
                onNavigate={() => onNavigateToSprint(row.sprint.id)}
                onNavigateToStream={onNavigateToStream}
                onNavigateToUnassigned={onNavigateToUnassigned}
                onOpenEvent={onOpenEvent}
              />
            ))}
          </>
        )}
      </div>
    </TeamChrome>
  );
}
