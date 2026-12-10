// Small pieces shared between modals, living here rather than in whichever modal
// happened to declare them first — that is how files start importing each other.

import { type ReactNode } from 'react';
import type { PlanningState } from '../types';
import { Modal } from '../components/primitives';
import { SegmentedToggle } from '../components/SegmentedToggle';
import modalStyles from './modals.module.css';
import styles from './parts.module.css';

/** A labelled key/value line inside a calc block; `big` is the emphasised variant
 *  for a block's headline figure. Used by the sprint and metrics modals. */
export function Row({ k, v, big }: { k: ReactNode; v: ReactNode; big?: boolean }) {
  return (
    <div className={`calc ${styles.row}`} data-big={big || undefined}>
      <span title={typeof k === 'string' ? k : undefined} className={styles.key}>{k}</span>
      <span className={`mono ${styles.value}`}>{v}</span>
    </div>
  );
}

/**
 * The modal a screen shows when the thing it was opened for is gone — deleted in
 * another tab, or dropped by a sync that landed while the dialog was open.
 *
 * Six modals each hand-rolled this: the same frame, the same muted line, differing
 * only in the noun. Keeping it in one place also keeps the wording consistent,
 * which matters more than it looks — this is the only message in the app that has
 * to explain an absence the user did not cause.
 */
export function GoneModal({
  title,
  icon,
  noun,
  onClose,
  width = 520,
}: {
  title: string;
  icon?: ReactNode;
  /** The thing that vanished, as it reads mid-sentence: "release", "work item". */
  noun: string;
  onClose: () => void;
  width?: number;
}) {
  return (
    <Modal title={title} icon={icon} onClose={onClose} width={width}>
      <span className="t3">This {noun} no longer exists.</span>
    </Modal>
  );
}

// ── A work stream's app-owned settings ──────────────────────────────────────
// Set from two places — the edit-stream form and the stream analysis modal — so
// the options, their tooltips and the hint that explains the choice live here once.
// Each sits in a plain block so the toggle keeps its own width inside a flex-column
// card instead of stretching across it.

/** The planning-status switch and the hint explaining the current choice. */
export function PlanningStateToggle({ value, onChange }: { value: PlanningState; onChange: (v: PlanningState) => void }) {
  return (
    <div>
      <SegmentedToggle
        value={value}
        onChange={onChange}
        ariaLabel="Planning status"
        options={[
          { value: 'open', label: 'Open', title: 'Planning in progress — under-planned capacity is flagged and can raise the alarm' },
          { value: 'deferred', label: 'Deferred', title: 'Tickets intentionally not written yet (e.g. research pending) — mutes the alarm only' },
          { value: 'complete', label: 'Scope complete', title: 'All work is defined — reserved capacity beyond the scope reads as over-reservation' },
        ]}
      />
      <span className={modalStyles.fieldHint}>
        {value === 'open'
          ? 'Planning in progress. Reserved capacity with little created work flags as under-planned.'
          : value === 'deferred'
            ? 'Alarm muted (tickets deferred, e.g. research pending). Still reads un-judgeable, never on-track.'
            : 'Scope is fully defined — the created work is the whole scope. Reserved engineers beyond it read as over-reserved and feed the rebalancing suggestion.'}
      </span>
    </div>
  );
}

/** The counted/muted switch and the hint explaining the current choice. */
export function MutedToggle({ muted, onChange }: { muted: boolean; onChange: (muted: boolean) => void }) {
  return (
    <div>
      <SegmentedToggle
        value={muted ? 'muted' : 'counted'}
        onChange={(v) => onChange(v === 'muted')}
        ariaLabel="Whether this stream counts toward the plan"
        options={[
          { value: 'counted', label: 'Counted', title: 'Normal: this stream is the team’s work and appears in every export, summary and capacity figure' },
          { value: 'muted', label: 'Muted', title: 'Informational only: kept and browsable, but left out of exports, summaries and the plan’s capacity maths' },
        ]}
      />
      <span className={modalStyles.fieldHint}>
        {muted
          ? 'Muted. Still synced and browsable, but left out of TSV exports, summary reports, and the plan’s capacity maths — its engineer reservation isn’t contended for and its points aren’t counted as scope.'
          : 'Counted normally. Mute a stream that exists for reporting rather than for work this team delivers — a vestigial epic, or a roll-up someone else owns.'}
      </span>
    </div>
  );
}
