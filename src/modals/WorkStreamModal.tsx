// Part of the app's modal set. Reads what it needs from the store and commits
// through getActions(), so callers supply only ids and an onClose.

import { useState } from 'react';
import { type PlanningState } from '../types';
import { fmtShort } from '../lib/dates';
import { effectiveStreamCodeFreeze, planEndISO, streamFreezeSource } from '../lib/derive';
import { getActions, selPlan, useStore } from '../store/store';
import { Icon } from '../components/Icon';
import { Modal, PButton, PField, PInput } from '../components/primitives';
import { MutedToggle, PlanningStateToggle } from './parts';
import modalStyles from './modals.module.css';

export function WorkStreamModal({ releaseId, wsId, onClose }: { releaseId: string; wsId?: string; onClose: () => void }) {
  const r = useStore((s) => selPlan(s, releaseId));
  const existing = wsId ? r?.workStreams.find((w) => w.id === wsId) : undefined;
  const editing = !!existing;
  // The connector owns the names of synced streams — keep the field read-only so a
  // local rename can't be silently overwritten on the next sync. engineersRequired is
  // app-owned and stays editable regardless.
  const nameLocked = !!existing?.externalId;
  const [name, setName] = useState(existing ? existing.name : '');
  const [engineers, setEngineers] = useState(
    existing && existing.engineersRequired != null ? String(existing.engineersRequired) : '',
  );
  const [planning, setPlanning] = useState<PlanningState>(existing ? existing.planningState : 'open');
  const [codeFreeze, setCodeFreeze] = useState(existing?.codeFreezeISO ?? '');
  const [muted, setMuted] = useState(existing ? existing.muted : false);
  // What a blank override falls back to: the stream's target build's freeze, else the
  // calendar's end. A new stream has no target yet, so it's the calendar's end.
  const unpinned = existing && { ...existing, codeFreezeISO: null };
  const inherits = r && (unpinned ? `${fmtShort(effectiveStreamCodeFreeze(r, unpinned))} (${streamFreezeSource(r, unpinned)})` : `${fmtShort(planEndISO(r))} (calendar end)`);
  const parseEngineers = (): number | null => {
    const n = Number(engineers);
    return engineers.trim() && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const save = () => {
    if (!name.trim()) return;
    const codeFreezeISO = codeFreeze || null;
    if (editing && wsId) {
      getActions().updateWorkStream(releaseId, wsId, { name: name.trim(), engineersRequired: parseEngineers(), planningState: planning, codeFreezeISO, muted });
    } else {
      const ws = getActions().createWorkStream(releaseId, name.trim());
      const er = parseEngineers();
      if (ws && (er != null || planning !== 'open' || codeFreezeISO || muted)) {
        getActions().updateWorkStream(releaseId, ws.id, { engineersRequired: er, planningState: planning, codeFreezeISO, muted });
      }
    }
    onClose();
  };
  return (
    <Modal
      title={editing ? 'Edit work stream' : 'New work stream'}
      icon={Icon.stream}
      onClose={onClose}
      width={520}
      footer={
        <>
          <PButton variant="subtle" onClick={onClose}>
            Cancel
          </PButton>
          <PButton onClick={save} disabled={!name.trim()}>
            {editing ? 'Save' : 'Create'}
          </PButton>
        </>
      }
    >
      <PField label="Name" hint={nameLocked ? 'managed by the connector' : undefined}>
        <PInput
          autoFocus={!nameLocked}
          value={name}
          disabled={nameLocked}
          placeholder="e.g. Checkout API"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
      </PField>
      <PField label="Engineers required" hint="drives the capacity-fit health forecast">
        <PInput
          autoFocus={nameLocked}
          type="number"
          min="0"
          step="1"
          value={engineers}
          placeholder="e.g. 2"
          onChange={(e) => setEngineers(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
      </PField>
      <PField label="Planning status">
        <PlanningStateToggle value={planning} onChange={setPlanning} />
      </PField>
      <PField
        label="Code freeze override"
        hint={inherits ? `leave blank to use ${inherits}` : 'leave blank to use its target build’s freeze, else the calendar’s end'}
      >
        <PInput
          type="date"
          value={codeFreeze}
          min={r?.sprints.length ? r.sprints[0].startISO : undefined}
          onChange={(e) => setCodeFreeze(e.target.value)}
        />
      </PField>
      <PField label="Counts toward this plan">
        <MutedToggle muted={muted} onChange={setMuted} />
      </PField>
      <span className={modalStyles.noteBare}>
        {nameLocked
          ? "This stream's name is managed by the connector. Engineers required is kept locally and survives sync."
          : "A work stream groups related work items across the plan's sprints. Engineers required is kept locally and survives connector sync."}
      </span>
    </Modal>
  );
}
