import type { ReactNode } from 'react';
import type { WorkItem } from '../types';
import { blockedAge } from '../lib/derive';
import { blockedAgeSentence } from '../lib/historyReadouts';
import styles from './BlockedAge.module.css';

/**
 * How long a Blocked item has been blocked, as a compact chip beside its status —
 * the card and the table both use it. Renders nothing unless the item is Blocked
 * and has been seen so. Long spells (BLOCKED_LONG_DAYS) take the blocked tone.
 */
export function BlockedAge({ item }: { item: Pick<WorkItem, 'status' | 'blockedSinceISO'> }) {
  const age = blockedAge(item);
  if (!age) return null;
  return (
    <span className={`mono ${styles.chip} ${age.long ? styles.long : ''}`} title={blockedAgeSentence(age.sinceISO, age.days)}>
      {age.days === 0 ? 'today' : `${age.days}d`}
    </span>
  );
}

/** A status control (pill or select) with the item's blocked age beside it. */
export function WithBlockedAge({ item, children }: { item: Pick<WorkItem, 'status' | 'blockedSinceISO'>; children: ReactNode }) {
  return (
    <span className={styles.withAge}>
      {children}
      <BlockedAge item={item} />
    </span>
  );
}
