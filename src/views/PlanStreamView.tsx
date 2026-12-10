import type { HistoryFold, ReleaseViewProps, StreamRowData } from '../hooks/usePlanView';
import { CompletedStreamsFold, HistoryFoldBar, LaneHistoryCell } from '../components/Fold';
import { fmtShort } from '../lib/dates';
import { SegBar } from '../components/Badges';
import { EmptyState } from '../components/EmptyState';
import { TeamChrome } from '../components/TeamChrome';
import { VDivider } from '../components/VDivider';
import { Sparkline } from '../components/Trend';
import { VerdictLine } from '../components/VerdictLine';
import { StreamAssessmentChips } from '../components/StreamAssessmentChips';
import releaseStyles from '../routes/TeamPlan.module.css';

function StreamRow({
  row,
  history,
  onNavigateToStream,
  onNavigateToSprint,
  onNavigateToUnassigned,
  onOpenStreamHealth,
  onEditStream,
}: {
  row: StreamRowData;
  history: HistoryFold | null;
  onNavigateToStream: (wsId: string) => void;
  onNavigateToSprint: (sprintId: string) => void;
  onNavigateToUnassigned: () => void;
  onOpenStreamHealth: (wsId: string) => void;
  onEditStream: (wsId: string) => void;
}) {
  const { ws, itemCount, points, segs, series, health, forecast, runway, lane } = row;
  // While History is closed, the lane draws only the sprints in view, and one
  // History cell stands in for this stream's work before them.
  const folded = history !== null && !history.open;
  const filled = lane.filter((e) => e.n > 0 && (!folded || e.sprintIndex >= history.windowStart));
  const historyCell = folded && row.history && row.history.n > 0 ? row.history : null;
  const activeIndex = lane.find((e) => e.isActive)?.sprintIndex ?? -1;
  // Assessed even with no items: an empty stream holding reserved engineers is the
  // case the delivery verdict alone used to paint green.
  const showVerdict = ws !== null;
  const handleClick = ws !== null ? () => onNavigateToStream(ws.id) : onNavigateToUnassigned;

  return (
    <div
      className={['card', releaseStyles.sprintrow, ws?.muted && 'muted-stream'].filter(Boolean).join(' ')}
      onClick={handleClick}
      style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', flexShrink: 0, cursor: 'pointer' }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '9px 14px',
          background: 'var(--rt-fill)',
          borderBottom: '1.5px solid var(--rt-line)',
        }}
      >
        <span
          title={ws ? ws.name : 'Unassigned'}
          style={{
            fontWeight: 'var(--rt-fw-display)',
            fontSize: 'var(--rt-fs-lg)',
            color: ws ? 'var(--rt-ink)' : 'var(--rt-t3)',
            fontStyle: ws ? undefined : 'italic',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0,
            flex: '0 1 auto',
            lineHeight: 1.1,
          }}
        >
          {ws ? ws.name : 'Unassigned'}
        </span>
        <VDivider stretch />
        <span className="mono" style={{ fontSize: 'var(--rt-fs-xs)', fontWeight: 'var(--rt-fw-bold)', color: 'var(--rt-t3)', whiteSpace: 'nowrap', flex: '0 0 auto' }}>
          {itemCount} item{itemCount !== 1 ? 's' : ''}
        </span>
        <VDivider stretch />
        <span className="mono" style={{ fontSize: 'var(--rt-fs-xs)', fontWeight: 'var(--rt-fw-bold)', color: 'var(--rt-t3)', whiteSpace: 'nowrap', flex: '0 0 auto' }}>
          {points} pts
        </span>
        {ws && ws.engineersRequired != null && (
          <>
            <VDivider stretch />
            <span
              className="mono"
              title={`${ws.engineersRequired} engineer${ws.engineersRequired !== 1 ? 's' : ''} required`}
              style={{ fontSize: 'var(--rt-fs-xs)', fontWeight: 'var(--rt-fw-bold)', color: 'var(--rt-t2)', whiteSpace: 'nowrap', flex: '0 0 auto' }}
            >
              {ws.engineersRequired} eng
            </span>
          </>
        )}
        <div style={{ flex: 1, minWidth: 40, marginLeft: 4 }}>{itemCount > 0 && <SegBar segs={segs} height={9} />}</div>
        {series.length > 0 && <Sparkline series={series} activeIndex={activeIndex} />}
        {showVerdict && (
          <StreamAssessmentChips
            forecast={forecast}
            runway={runway}
            health={health}
            planningState={ws!.planningState}
            muted={ws!.muted}
            onOpenDelivery={() => (forecast.verdict === 'unconfigured' ? onEditStream(ws!.id) : onOpenStreamHealth(ws!.id))}
            onOpenPlanning={() => (runway.verdict === 'unconfigured' ? onEditStream(ws!.id) : onOpenStreamHealth(ws!.id))}
          />
        )}
      </div>
      <div style={{ padding: '10px 13px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Badge-free: the header strip's chips already carry both verdicts, so this
            line is only the delivery verdict's plain-language "why". */}
        {showVerdict && (
          <VerdictLine
            forecast={forecast}
            badge={false}
            onOpen={() => (forecast.verdict === 'unconfigured' ? onEditStream(ws!.id) : onOpenStreamHealth(ws!.id))}
          />
        )}
        {filled.length === 0 && !historyCell ? (
          <div
            className="card dash"
            style={{ minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--rt-t3)', fontSize: 'var(--rt-fs-sm)' }}
          >
            No work items
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 7, minWidth: 0 }}>
            {historyCell && history && <LaneHistoryCell history={historyCell} onOpen={history.onToggle} />}
            {filled.map((e) => (
              <div
                key={e.sprint.id}
                className={['card', e.isActive && releaseStyles.active].filter(Boolean).join(' ')}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onNavigateToSprint(e.sprint.id);
                }}
                style={{
                  flex: `${e.n} 1 0`,
                  minWidth: 96,
                  padding: '8px 11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  overflow: 'hidden',
                  background: e.isActive ? undefined : 'var(--rt-paper)',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span
                    style={{
                      fontSize: 'var(--rt-fs-base)',
                      fontWeight: 'var(--rt-fw-semibold)',
                      color: 'var(--rt-t2)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      flex: '1 1 auto',
                      minWidth: 0,
                    }}
                  >
                    {e.sprint.name}
                  </span>
                  <span className="mono" style={{ fontSize: 'var(--rt-fs-xs)', color: 'var(--rt-t3)', flex: '0 0 auto' }}>
                    {e.n}
                  </span>
                </div>
                <div style={{ fontSize: 'var(--rt-fs-micro)', color: 'var(--rt-t3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {fmtShort(e.sprint.startISO)} – {fmtShort(e.sprint.endISO)}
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

/** The release plan as cards, indexed by work stream — the transpose of
 *  PlanView. Each row is a stream with its health verdict and a cell per sprint. */
export function PlanStreamView(props: ReleaseViewProps) {
  const { release: r, streamRows, completedStreamRows, completedOpen, onToggleCompleted, history, onNavigateToStream, onNavigateToSprint, onNavigateToUnassigned, onOpenStreamHealth, onEditStream } = props;
  const renderRow = (row: StreamRowData) => (
    <StreamRow
      key={row.ws ? row.ws.id : '__unassigned__'}
      row={row}
      history={history}
      onNavigateToStream={onNavigateToStream}
      onNavigateToSprint={onNavigateToSprint}
      onNavigateToUnassigned={onNavigateToUnassigned}
      onOpenStreamHealth={onOpenStreamHealth}
      onEditStream={onEditStream}
    />
  );
  return (
    <TeamChrome {...props}>
      <div style={{ flex: 1, overflow: 'hidden' }}>
        <div style={{ height: '100%', padding: '16px 22px', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {history && <HistoryFoldBar history={history} />}
          {streamRows.length === 0 && completedStreamRows.length === 0 ? (
            <EmptyState>
              {r.connector ? 'No work streams yet. Run a sync to populate the plan.' : 'No work streams yet.'}
            </EmptyState>
          ) : (
            streamRows.map(renderRow)
          )}
          {completedStreamRows.length > 0 && (
            <CompletedStreamsFold count={completedStreamRows.length} open={completedOpen} onToggle={onToggleCompleted}>
              {completedStreamRows.map(renderRow)}
            </CompletedStreamsFold>
          )}
        </div>
      </div>
    </TeamChrome>
  );
}
