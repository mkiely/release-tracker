import type { ReleaseViewProps, SprintRowData } from '../hooks/usePlanView';
import { HistoryFoldBar } from '../components/Fold';
import { STATUSES } from '../types';
import { fmtShort } from '../lib/dates';
import { Icon } from '../components/Icon';
import { SegBar, StatusPill } from '../components/Badges';
import { CapBarInline } from '../components/CapBarInline';
import { EmptyState } from '../components/EmptyState';
import { EventStrip } from '../components/EventStrip';
import { TeamChrome } from '../components/TeamChrome';
import { VDivider } from '../components/VDivider';
import { statusVars } from '../components/statusVars';
import { useScrollActiveIntoView } from '../hooks/useScrollActiveIntoView';
import releaseStyles from '../routes/TeamPlan.module.css';

function StatusLegend() {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {STATUSES.map((s) => (
        <span
          key={s}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--rt-fs-sm)', color: 'var(--rt-t2)' }}
        >
          <span className="dot" style={{ background: statusVars(s).dot }} />
          {s}
        </span>
      ))}
    </div>
  );
}

function SprintRow({
  row,
  rowRef,
  onNavigate,
  onNavigateToStream,
  onOpenEvent,
}: {
  row: SprintRowData;
  rowRef?: React.Ref<HTMLDivElement>;
  onNavigate: () => void;
  onNavigateToStream: (wsId: string) => void;
  onOpenEvent: (eventId: string) => void;
}) {
  const { sprint: sp, isActive, isPast, vel, planned, donePts, itemCount, events, lane } = row;
  return (
    <div
      ref={rowRef}
      className={['card', releaseStyles.sprintrow, isActive && releaseStyles.active].filter(Boolean).join(' ')}
      onClick={onNavigate}
      style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', cursor: 'pointer' }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
          padding: '9px 14px',
          background: 'var(--rt-fill)',
          borderBottom: `1.5px solid ${isActive ? 'var(--rt-st-ac-dot)' : 'var(--rt-line)'}`,
        }}
      >
        <span
          title={sp.name}
          style={{
            fontWeight: 'var(--rt-fw-display)',
            fontSize: 'var(--rt-fs-lg)',
            color: 'var(--rt-ink)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0,
            flex: '0 1 auto',
            lineHeight: 1.1,
          }}
        >
          {sp.name}
        </span>
        <span style={{ fontSize: 'var(--rt-fs-xs)', color: 'var(--rt-t3)', whiteSpace: 'nowrap', flex: '0 0 auto' }}>
          {fmtShort(sp.startISO)} – {fmtShort(sp.endISO)}
        </span>
        <VDivider stretch />
        <span className="mono" style={{ fontSize: 'var(--rt-fs-xs)', fontWeight: 'var(--rt-fw-bold)', color: 'var(--rt-t3)', whiteSpace: 'nowrap', flex: '0 0 auto' }}>
          {itemCount} item{itemCount !== 1 ? 's' : ''}
        </span>
        <VDivider stretch />
        <CapBarInline planned={planned} cap={vel} />
        {isPast && (
          <StatusPill
            status="Complete"
            sm
            label={`${donePts}/${vel} pts done`}
            title="Points completed vs. this sprint's planned velocity"
          />
        )}
        <EventStrip events={events} align="flex-end" onEventClick={onOpenEvent} />
      </div>
      <div style={{ padding: '10px 13px' }}>
        {lane.length === 0 ? (
          <div
            className="card dash"
            style={{
              minHeight: 44,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--rt-t3)',
              fontSize: 'var(--rt-fs-sm)',
            }}
          >
            No work items
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 7, minWidth: 0 }}>
            {lane.map((e) => (
              <div
                key={e.ws ? e.ws.id : '__unassigned__'}
                className="card"
                onClick={
                  e.ws
                    ? (ev) => {
                        ev.stopPropagation();
                        onNavigateToStream(e.ws!.id);
                      }
                    : undefined
                }
                style={{
                  flex: `${e.n} 1 0`,
                  minWidth: 86,
                  padding: '8px 11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  overflow: 'hidden',
                  background: 'var(--rt-paper)',
                  cursor: e.ws ? 'pointer' : 'default',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span
                    style={{
                      fontSize: 'var(--rt-fs-base)',
                      fontWeight: 'var(--rt-fw-semibold)',
                      color: e.ws ? 'var(--rt-t2)' : 'var(--rt-t3)',
                      fontStyle: e.ws ? undefined : 'italic',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      flex: '1 1 auto',
                      minWidth: 0,
                    }}
                  >
                    {e.ws ? e.ws.name : 'Unassigned'}
                  </span>
                  <span className="mono" style={{ fontSize: 'var(--rt-fs-xs)', color: 'var(--rt-t3)', flex: '0 0 auto' }}>
                    {e.n}
                  </span>
                </div>
                <SegBar segs={e.segs} height={9} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The release plan as cards, indexed by sprint: a row per sprint, each carrying
 *  its capacity meter, events, and a lane of work-stream cards. The app's
 *  reference screen — see docs/release-tracker-handoff/README.md for the row spec. */
export function PlanView(props: ReleaseViewProps) {
  const {
    release: r,
    team,
    sprintRows,
    historyRows,
    history,
    teamVelocity,
    onNavigateToSprint,
    onNavigateToStream,
    onOpenEvent,
  } = props;
  const activeRowRef = useScrollActiveIntoView<HTMLDivElement>();

  return (
    <TeamChrome {...props}>
      <div style={{ flex: 1, overflow: 'hidden' }}>
        <div
          style={{
            height: '100%',
            padding: '16px 22px',
            overflow: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <span className="tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {Icon.sprint}Sprints · {sprintRows.length}{history ? ` + ${history.sprintCount} in history` : ''}
              </span>
              <VDivider stretch />
              <span style={{ fontSize: 'var(--rt-fs-xs)', color: 'var(--rt-t3)' }}>{team ? team.name : '—'}</span>
              <VDivider stretch />
              <span style={{ fontSize: 'var(--rt-fs-xs)', color: 'var(--rt-t3)' }}>Velocity {teamVelocity} pts</span>
            </div>
            <StatusLegend />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {r.sprints.length === 0 ? (
              <EmptyState>
                {r.connector
                  ? 'No sprints yet. Run a sync to populate the plan.'
                  : 'No sprints configured.'}
              </EmptyState>
            ) : (
              <>
                {history && (
                  <HistoryFoldBar history={history}>
                    {historyRows.map((row) => (
                      <SprintRow
                        key={row.sprint.id}
                        row={row}
                        onNavigate={() => onNavigateToSprint(row.sprint.id)}
                        onNavigateToStream={onNavigateToStream}
                        onOpenEvent={onOpenEvent}
                      />
                    ))}
                  </HistoryFoldBar>
                )}
                {sprintRows.map((row) => (
                  <SprintRow
                    key={row.sprint.id}
                    row={row}
                    rowRef={row.isActive ? activeRowRef : undefined}
                    onNavigate={() => onNavigateToSprint(row.sprint.id)}
                    onNavigateToStream={onNavigateToStream}
                    onOpenEvent={onOpenEvent}
                  />
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </TeamChrome>
  );
}

