import type { ReactNode } from 'react';
import type { HistoryFold, LaneHistory } from '../hooks/usePlanView';
import { fmtShort } from '../lib/dates';
import { SegBar } from './Badges';
import { Icon } from './Icon';
import styles from './Fold.module.css';

/** A collapsible band: a real button that says what is folded and how much, and
 *  the folded content beneath it while open. `flush` for the table density, whose
 *  rows run edge to edge. */
export function Fold({
  label,
  meta,
  open,
  onToggle,
  flush,
  children,
}: {
  label: string;
  meta: string;
  open: boolean;
  onToggle: () => void;
  flush?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={[styles.fold, flush && styles.flush].filter(Boolean).join(' ')}>
      <button type="button" className={styles.bar} aria-expanded={open} onClick={onToggle}>
        <span className={styles.chev} aria-hidden="true">{open ? Icon.chevDown : Icon.chevRight}</span>
        <span className={styles.label}>{label}</span>
        <span className={styles.meta}>{meta}</span>
      </button>
      {open && children != null && <div className={styles.body}>{children}</div>}
    </div>
  );
}

/** The History fold's summary line: how many sprints, when, and what got done. */
function historyMeta(h: HistoryFold): string {
  return `${h.sprintCount} sprint${h.sprintCount === 1 ? '' : 's'} · ${fmtShort(h.firstISO)} – ${fmtShort(h.lastISO)} · ${h.donePts}/${h.planned} pts done`;
}

/** The History fold on a plan screen. */
export function HistoryFoldBar({ history, flush, children }: { history: HistoryFold; flush?: boolean; children?: ReactNode }) {
  return (
    <Fold label="History" meta={historyMeta(history)} open={history.open} onToggle={history.onToggle} flush={flush}>
      {children}
    </Fold>
  );
}

/** A stream lane's stand-in for the sprints folded into History: its work there,
 *  summed. Opens History in place. */
export function LaneHistoryCell({ history, onOpen }: { history: LaneHistory; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={styles.laneCell}
      title={`${history.n} item${history.n === 1 ? '' : 's'} in ${history.sprintCount} earlier sprint${history.sprintCount === 1 ? '' : 's'}. Click to show them.`}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen();
      }}
    >
      <span className={styles.laneCellHead}>
        History <span className="mono t3">{history.n}</span>
      </span>
      <span className={styles.laneCellMeta}>
        {history.sprintCount} sprint{history.sprintCount === 1 ? '' : 's'} · {history.points} pts
      </span>
      <SegBar segs={history.segs} height={9} />
    </button>
  );
}

/** Closed-out streams: every item done and their freeze passed (lib/planWindow). */
export function CompletedStreamsFold({ count, open, onToggle, flush, children }: { count: number; open: boolean; onToggle: () => void; flush?: boolean; children?: ReactNode }) {
  return (
    <Fold
      label="Completed streams"
      meta={`${count} closed out: work done, freeze passed`}
      open={open}
      onToggle={onToggle}
      flush={flush}
    >
      {children}
    </Fold>
  );
}
