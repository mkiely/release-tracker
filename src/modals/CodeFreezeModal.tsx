// Part of the app's modal set. Reads what it needs from the store, so callers supply
// only ids and an onClose.
//
// Read-only since schema v36. A team has no plan-wide freeze to edit: a stream's
// deadline is its target build's freeze, which the connector owns, or its own
// override, which is edited on the stream. So this lists the freezes and leads to
// the streams.

import { fmtShort, todayISO } from '../lib/dates';
import { freezeGroups, planEndISO, streamDeadlines } from '../lib/derive';
import { selPlan, useStore } from '../store/store';
import { useApp } from '../app-context';
import { Icon } from '../components/Icon';
import { Modal, PButton } from '../components/primitives';
import { FreezeList } from '../components/ui/FreezeList';
import modalStyles from './modals.module.css';

export function CodeFreezeModal({ releaseId, onClose }: { releaseId: string; onClose: () => void }) {
  const r = useStore((s) => selPlan(s, releaseId))!;
  const { openModal } = useApp();
  const today = todayISO();
  const deadlines = streamDeadlines(r);
  const groups = freezeGroups(deadlines);
  const ahead = groups.filter((g) => g.dateISO >= today);
  const passed = groups.filter((g) => g.dateISO < today).reverse();
  const withDeadline = new Set(deadlines.map((d) => d.id));
  const none = r.workStreams.filter((ws) => !ws.muted && !withDeadline.has(ws.id));
  const openStream = (wsId: string) => openModal({ type: 'stream', releaseId, wsId });

  return (
    <Modal
      title="Code freezes"
      icon={Icon.snowflake}
      onClose={onClose}
      width={560}
      footer={<PButton onClick={onClose}>Done</PButton>}
    >
      <span className={modalStyles.noteBare}>
        Each work stream plans against the freeze of the build it aims at, which comes from the connector. A stream can
        override it with its own date in its settings. A stream with neither plans to the end of the calendar
        ({fmtShort(planEndISO(r))}).
      </span>
      <FreezeList label="Ahead" groups={ahead} today={today} onOpenStream={openStream} />
      <FreezeList label="Frozen" groups={passed} today={today} onOpenStream={openStream} />
      {none.length > 0 && (
        <FreezeList
          label="No deadline of their own"
          groups={[{ dateISO: planEndISO(r), build: 'Calendar end', streams: none.map((ws) => ({ id: ws.id, name: ws.name, dateISO: planEndISO(r), build: null, source: 'calendar end' })) }]}
          today={today}
          onOpenStream={openStream}
        />
      )}
    </Modal>
  );
}
