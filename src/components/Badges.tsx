import type { CSSProperties, ReactNode } from 'react';
import type { EventImportance, Status, StatusSeg } from '../types';
import { Icon } from './Icon';
import { statusVars, warningVars } from './statusVars';
import styles from './Badges.module.css';

/** A calendar-event chip (flag + label + optional date or date range). Long labels are
 *  truncated to `max` chars with the full text in a tooltip. `critical` gives it
 *  a warning visual semantic — the Blocked status tone plus the app's alert-triangle
 *  icon (same language as the release's other warning chips) instead of the plain
 *  flag — reserved for the code-freeze marker. Its `onClick` (when provided by the
 *  caller) opens the dedicated code-freeze editor rather than the plain event modal. */
export function EventBadge({
  children,
  date,
  max = 22,
  critical,
  importance = 'normal',
  onClick,
}: {
  children: ReactNode;
  date?: string;
  max?: number;
  critical?: boolean;
  /** A real event's weight: low recedes, high inverts to solid ink. Ignored when
   *  `critical`, whose amber already outranks it. */
  importance?: EventImportance;
  onClick?: () => void;
}) {
  const full = typeof children === 'string' ? children : null;
  const txt = full && full.length > max ? full.slice(0, max - 1) + '…' : children;
  const cv = warningVars();
  const tone = critical ? '' : importance === 'low' ? styles.low : importance === 'high' ? styles.high : '';
  const title = [full, date, !critical && importance !== 'normal' ? `${importance} importance` : null].filter(Boolean).join(' · ');
  return (
    <span
      className={tone ? `${styles.badge} ${tone}` : styles.badge}
      title={title || undefined}
      onClick={onClick ? (e) => { e.stopPropagation(); onClick(); } : undefined}
      style={{
        cursor: onClick ? 'pointer' : undefined,
        ...(critical ? { borderColor: cv.soft, background: cv.soft, color: cv.text } : undefined),
      }}
    >
      {critical ? (
        <span className={styles.warnIcon} style={{ color: cv.dot }}>{Icon.alert}</span>
      ) : (
        <span className={styles.flag} />
      )}
      <span className={styles.text}>{txt}</span>
      {date ? <span className={styles.date} style={critical ? { color: cv.text, opacity: 0.75 } : undefined}>{date}</span> : null}
    </span>
  );
}

/**
 * A soft-tinted status pill (dot + label). `sm` is the compact form used in
 * dense table rows; the default is the slightly larger form used as a column
 * heading. `label` overrides the displayed text (e.g. an item's native workflow
 * state) while colors stay keyed to the canonical category.
 */
export function StatusPill({ status, sm, label, title }: { status: Status; sm?: boolean; label?: string; title?: string }) {
  const { soft, text, dot } = statusVars(status);
  const d = sm ? 5 : 6;
  const display = label ?? status;
  return (
    <span
      title={title ?? display}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: sm ? '1px 7px 1px 6px' : '2px 9px 2px 7px',
        borderRadius: 20,
        background: soft,
        color: text,
        fontSize: 'var(--rt-fs-xs)',
        fontWeight: sm ? 'var(--rt-fw-semibold)' : 'var(--rt-fw-bold)',
        whiteSpace: 'nowrap',
        minWidth: 0,
        maxWidth: '100%',
      }}
    >
      <span style={{ width: d, height: d, borderRadius: '50%', background: dot, flexShrink: 0 }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{display}</span>
    </span>
  );
}

// segmented micro-bar showing status breakdown of a set of items
export function SegBar({ segs, height = 7, radius = 4 }: { segs: StatusSeg[]; height?: number; radius?: number }) {
  return (
    <div style={{ display: 'flex', height, borderRadius: radius, overflow: 'hidden', background: 'var(--rt-fill)', gap: 1.5 }}>
      {segs.map((s, i) => (
        <div key={i} style={{ flex: s.v, background: statusVars(s.k).dot }} />
      ))}
    </div>
  );
}

// simple completion meter (home cards)
export function Meter({ v, w = '100%' }: { v: number; w?: CSSProperties['width'] }) {
  return (
    <div style={{ height: 7, width: w, borderRadius: 4, background: 'var(--rt-fill)', overflow: 'hidden' }}>
      <div style={{ height: '100%', width: `${Math.round(v * 100)}%`, background: 'var(--rt-st-ac-dot)' }} />
    </div>
  );
}
