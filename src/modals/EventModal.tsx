// Part of the app's modal set. Reads what it needs from the store and commits
// through getActions(), so callers supply only ids and an onClose.

import { useState } from 'react';
import { dOf, fmtShort } from '../lib/dates';
import { getActions, selPlan, useStore } from '../store/store';
import { Icon } from '../components/Icon';
import { Modal, PButton, PField, PInput } from '../components/primitives';
import { Callout } from '../components/ui/Callout';
import { SegmentedToggle, type SegOption } from '../components/SegmentedToggle';
import type { EventImportance } from '../types';
import modalStyles from './modals.module.css';

const IMPORTANCE: SegOption<EventImportance>[] = [
  { value: 'low', label: 'Low', title: 'A muted chip: worth knowing, easy to skim past' },
  { value: 'normal', label: 'Normal', title: 'The plain chip' },
  { value: 'high', label: 'High', title: 'A solid chip that stands out on the row' },
];

export function EventModal({ releaseId, eventId, onClose }: { releaseId: string; eventId?: string; onClose: () => void }) {
  const r = useStore((s) => selPlan(s, releaseId))!;
  const existing = eventId ? r.events.find((e) => e.id === eventId) : null;
  const editing = !!existing;
  const [label, setLabel] = useState(existing ? existing.label : '');
  const [start, setStart] = useState(existing ? existing.startISO : '');
  const [end, setEnd] = useState(existing ? existing.endISO : '');
  const [importance, setImportance] = useState<EventImportance>(existing ? existing.importance : 'normal');
  // A one-day event is the default, so End follows Start until someone sets it
  // apart; an existing span already has.
  const [endSet, setEndSet] = useState(!!existing && existing.endISO !== existing.startISO);
  const effEnd = endSet && end >= start ? end : start;
  const spanned = start ? r.sprints.filter((s) => s.startISO <= effEnd && s.endISO >= start) : [];
  const firstSp = spanned[0];
  const lastSp = spanned[spanned.length - 1];
  const outside = !!start && (!spanned.length || start < firstSp.startISO || effEnd > lastSp.endISO);
  const days = start ? spanDays(start, effEnd) : 0;

  const changeStart = (v: string) => {
    setStart(v);
    // Moving the start past a set end drags the end along rather than leaving an
    // impossible span for Save to reject.
    if (endSet && v && end < v) setEnd(v);
  };
  const changeEnd = (v: string) => {
    setEnd(v);
    setEndSet(!!v && v !== start);
  };
  const save = () => {
    if (!label.trim() || !start) return;
    const input = { label: label.trim(), startISO: start, endISO: effEnd, importance };
    if (editing) getActions().updateEvent(releaseId, eventId!, input);
    else getActions().createEvent(releaseId, input);
    onClose();
  };
  const remove = () => {
    getActions().deleteEvent(releaseId, eventId!);
    onClose();
  };
  const minDate = r.sprints.length ? r.sprints[0].startISO : undefined;
  const maxDate = r.sprints.length ? r.sprints[r.sprints.length - 1].endISO : undefined;
  return (
    <Modal
      title={editing ? 'Edit event' : 'New event'}
      icon={Icon.event}
      onClose={onClose}
      width={460}
      footer={
        <>
          {editing && (
            <PButton variant="danger" onClick={remove} className={modalStyles.pushRight}>
              Delete
            </PButton>
          )}
          <PButton variant="subtle" onClick={onClose}>
            Cancel
          </PButton>
          <PButton onClick={save} disabled={!label.trim() || !start}>
            {editing ? 'Save event' : 'Add event'}
          </PButton>
        </>
      }
    >
      <PField label="Label">
        <PInput autoFocus value={label} placeholder="e.g. Offsite" onChange={(e) => setLabel(e.target.value)} />
      </PField>
      <div className={`${modalStyles.row} ${modalStyles.rowWide}`}>
        <div className={modalStyles.grow}>
          <PField label="Start">
            <PInput type="date" value={start} min={minDate} max={maxDate} onChange={(e) => changeStart(e.target.value)} />
          </PField>
        </div>
        <div className={modalStyles.grow}>
          <PField label="End">
            <PInput
              type="date"
              value={start ? effEnd : ''}
              min={start || minDate}
              max={maxDate}
              disabled={!start}
              onChange={(e) => changeEnd(e.target.value)}
            />
          </PField>
        </div>
      </div>
      <PField label="Importance">
        <SegmentedToggle options={IMPORTANCE} value={importance} onChange={setImportance} ariaLabel="Importance" />
      </PField>
      <Callout tone={spanned.length && !outside ? 'active' : 'neutral'}>
        <>
          {!start ? (
            'Pick a date within the plan to place this event on a sprint.'
          ) : !spanned.length ? (
            'That date is outside the plan’s sprints.'
          ) : spanned.length === 1 ? (
            <>
              {days > 1 ? `${days} days, inside ` : 'Falls inside '}
              <strong className="ink">{firstSp.name}</strong> ({fmtShort(firstSp.startISO)} – {fmtShort(firstSp.endISO)}) — it'll
              show on that sprint row.
            </>
          ) : (
            <>
              {days} days across <strong className="ink">{firstSp.name}</strong> to <strong className="ink">{lastSp.name}</strong> — it'll
              show on each of those {spanned.length} sprint rows.
            </>
          )}
          {spanned.length > 0 && outside && ' Part of it falls outside the plan’s sprints.'}
        </>
      </Callout>
    </Modal>
  );
}

/** Calendar days in an inclusive span. Events are whole days, weekends included. */
function spanDays(startISO: string, endISO: string): number {
  return Math.round((dOf(endISO).getTime() - dOf(startISO).getTime()) / 86_400_000) + 1;
}
