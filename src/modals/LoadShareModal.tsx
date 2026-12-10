// Part of the app's modal set. Reads what it needs from the store and commits
// through getActions(), so callers supply only ids and an onClose.

import { useConnectorMeta } from '../hooks/useConnectorMeta';
import type { SharePayload } from '../lib/sharePlan';
import { Icon } from '../components/Icon';
import { Modal, PButton } from '../components/primitives';
import modalStyles from './modals.module.css';

// Shown when the app opens with a `#share=` link. Confirms loading a team from a
// decoded share payload (config + events + days off); work items, streams and the
// roster are not included and arrive when the user syncs.
export function LoadShareModal({
  payload,
  onConfirm,
  onClose,
}: {
  payload: SharePayload;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const meta = useConnectorMeta(payload.connector.type);
  const connName = meta?.label ?? payload.connector.type;
  const eventCount = payload.events.length;
  const sprintCount = payload.sprints.length;
  const handleConfirm = () => { onConfirm(); onClose(); };
  return (
    <Modal
      title="Load shared team"
      icon={Icon.team}
      onClose={onClose}
      width={460}
      footer={
        <>
          <PButton variant="subtle" onClick={onClose}>
            Cancel
          </PButton>
          <PButton onClick={handleConfirm}>
            Load team
          </PButton>
        </>
      }
    >
      <div className={`${modalStyles.stack} ${modalStyles.stackWide} ${modalStyles.lede}`}>
        <span>
          Load <strong className="ink">{payload.name}</strong> as a new team connected to{' '}
          <strong className="ink">{connName}</strong>?
        </span>
        <span className={modalStyles.noteBare}>
          This brings over the connector configuration{eventCount > 0 ? `, ${eventCount} event${eventCount !== 1 ? 's' : ''}` : ''}
          {sprintCount > 0 ? `, and ${sprintCount} sprint${sprintCount !== 1 ? 's' : ''} with days off` : ''}. Work items, work
          streams and the roster aren’t included — click Sync after loading to fetch them from your backend.
        </span>
      </div>
    </Modal>
  );
}
