import { useLayoutEffect } from 'react';
import { currentTypeScale } from '../store/textScale';
import type { WorkItem } from '../types';

/**
 * One fit-to-content column in a flex table. The flex layout sizes each cell
 * independently per row, so a column can only line up across rows by giving
 * every cell the same fixed width — these specs compute that width from the
 * widest rendered value instead of hard-coding it.
 */
export interface FitColumn {
  /** CSS custom property to set on the host (e.g. `--rt-col-status`). */
  cssVar: string;
  /** Candidate strings shown in the column, including the header label. */
  values: string[];
  /** `font-family` override for measurement (defaults to inherited app font). */
  fontFamily?: string;
  /** `font-weight` used to render the value (defaults to normal). */
  fontWeight?: string;
  /** Fixed px around the text — cell padding plus any dot/gap/pill chrome. */
  chrome: number;
  /** Floor so a short column (and its header) still reads cleanly. */
  min: number;
  /** Ceiling so a long value (e.g. a connector vocabulary) can't blow out. */
  max?: number;
}

/**
 * Size flex-table columns to their widest cell, capped by `max`, by writing a
 * px width into each column's CSS variable on `host`. Both the sticky header
 * and the body rows read the same variable, so they stay aligned. Recomputes
 * when `deps` change (item set, presentation mode) and once fonts finish
 * loading, since fallback metrics measure differently than the real face.
 */
export function useFitColumns(
  host: React.RefObject<HTMLElement | null>,
  columns: FitColumn[],
  deps: React.DependencyList,
): void {
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;

    const compute = () => {
      // A single hidden probe, restyled per column. `font-size` resolves the
      // --rt-fs-xs token (and the presentation-mode type scale) from the cascade,
      // so the measured width is in on-screen px. Column widths are stored as
      // scale-1 "base" px (the CSS multiplies them back by --rt-type-scale, same
      // as every other column), so divide the measured width by the current scale
      // before adding the base-px chrome and clamping to the base-px min/max.
      const scale = currentTypeScale();
      const probe = document.createElement('span');
      probe.style.cssText =
        'position:absolute;visibility:hidden;white-space:nowrap;font-size:var(--rt-fs-xs);';
      el.appendChild(probe);
      try {
        for (const col of columns) {
          probe.style.fontFamily = col.fontFamily ?? '';
          probe.style.fontWeight = col.fontWeight ?? '400';
          let widest = 0;
          for (const v of col.values) {
            probe.textContent = v;
            widest = Math.max(widest, probe.getBoundingClientRect().width);
          }
          let w = Math.ceil(widest / scale) + col.chrome;
          if (w < col.min) w = col.min;
          if (col.max != null && w > col.max) w = col.max;
          el.style.setProperty(col.cssVar, `${w}px`);
        }
      } finally {
        el.removeChild(probe);
      }
    };

    compute();
    // Re-measure once the web font lands so widths reflect real glyph metrics.
    let stale = false;
    document.fonts?.ready.then(() => {
      if (!stale) compute();
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Stable dependency key for the item tables' fit specs, for memoization. */
export function itemColumnsDep(items: WorkItem[]): string {
  return items
    // `b`: a blocked-age chip widens the status column, so its appearance refits it.
    .map((i) => `${i.key}${i.statusNative?.label ?? i.status}${i.dirtyFields.length ? 'd' : ''}${i.blockedSinceISO ? 'b' : ''}`)
    .join(' ');
}
