// Shared chrome — TopBar, Brand, SyncControls, SettingsPanel, NotFound.

import { HISTORY_WINDOW_OPTIONS, HistoryWindowStore, useHistoryWindow } from '../store/historyWindow';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { THEMES, ThemeStore, useTheme } from '../store/theme';
import { setViewMode, useViewMode, type DensityScreen } from '../store/viewMode';
import { TEXT_SCALES, TextScaleStore, useTextScale } from '../store/textScale';
import { PresentationStore, usePresentationMode } from '../store/presentationMode';
import type { Plan } from '../types';
import { getActions, selDirtyCount, useStore } from '../store/store';
import { useApp } from '../app-context';
import { useConnectorMeta } from '../hooks/useConnectorMeta';
import { useNarrowChrome } from '../hooks/useMediaQuery';
import { connectorCreateTypes } from '../sync/client';
import { relTime } from '../lib/dates';
import { BackupControl } from './BackupControl';
import { Breadcrumb, type Crumb } from './Breadcrumb';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { IconButton, PButton } from './primitives';
import { ShareButton } from './ShareButton';
import { statusVars } from './statusVars';
import styles from './AppChrome.module.css';

function ThemeSwatch({ bg, dot, size = 14 }: { bg: string; dot: string; size?: number }) {
  const r = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0, borderRadius: '50%', overflow: 'hidden' }}>
      <rect x="0" y="0" width={r} height={size} fill={bg} />
      <rect x={r} y="0" width={r} height={size} fill={dot} />
    </svg>
  );
}

/** Which density-bearing screen the URL is on; null where density doesn't apply. */
function useDensityScreen(): DensityScreen | null {
  // The plan screen keeps its release-era preference key ('release'), so a stored
  // density survives the move to /teams.
  const plan = useMatch('/teams/:id');
  const sprint = useMatch('/teams/:id/sprints/:sprintId');
  const stream = useMatch('/teams/:id/streams/:wsId');
  return plan ? 'release' : sprint ? 'sprint' : stream ? 'stream' : null;
}

const SCREEN_LABEL: Record<DensityScreen, string> = {
  release: 'team plan',
  sprint: 'sprint',
  stream: 'work stream',
};

export function SettingsPanel() {
  const theme = useTheme();
  const screen = useDensityScreen();
  // Hook order must not depend on the route, so read a density even where none applies.
  const viewMode = useViewMode(screen ?? 'release');
  const textScale = useTextScale();
  const historyWindow = useHistoryWindow();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onMouse = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouse);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouse);
    };
  }, [open]);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <IconButton
        icon={Icon.sliders}
        onClick={() => setOpen((o) => !o)}
        title="Settings"
      />
      {open && (
        <div className={styles.settings} role="dialog" aria-label="Settings">
          <div className={styles.settingsSection}>
            <div className={styles.settingsSectionLabel}>Colour</div>
            {THEMES.map((t, i) => {
              const isActive = t.id === theme;
              return (
                <button
                  key={t.id}
                  ref={i === 0 ? firstRef : undefined}
                  onClick={() => ThemeStore.set(t.id)}
                  className={`${styles.paletteOption} ${isActive ? styles.paletteOptionActive : ''}`}
                >
                  <ThemeSwatch bg={t.bg} dot={t.dot} size={16} />
                  <span style={{ flex: 1 }}>{t.label}</span>
                  {isActive && <span className="t2">{Icon.check}</span>}
                </button>
              );
            })}
          </div>
          {screen && (
            <>
              <div className={styles.settingsDivider} />
              <div className={styles.settingsSection}>
                <div className={styles.settingsSectionLabel} title="Remembered separately for each screen">
                  View style · {SCREEN_LABEL[screen]}
                </div>
                {(['cards', 'table'] as const).map((v) => {
                  const isActive = viewMode === v;
                  return (
                    <button
                      key={v}
                      onClick={() => setViewMode(screen, v)}
                      className={`${styles.paletteOption} ${isActive ? styles.paletteOptionActive : ''}`}
                    >
                      <span style={{ flex: 1 }}>{v === 'cards' ? 'Cards' : 'Table'}</span>
                      {isActive && <span className="t2">{Icon.check}</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {screen === 'release' && (
            <>
              <div className={styles.settingsDivider} />
              <div className={styles.settingsSection}>
                <div className={styles.settingsSectionLabel} title="Earlier sprints fold into History">
                  Ended sprints in view
                </div>
                {HISTORY_WINDOW_OPTIONS.map((n) => {
                  const isActive = historyWindow === n;
                  return (
                    <button
                      key={n}
                      onClick={() => HistoryWindowStore.set(n)}
                      className={`${styles.paletteOption} ${isActive ? styles.paletteOptionActive : ''}`}
                    >
                      <span className={styles.grow}>Last {n}</span>
                      {isActive && <span className="t2">{Icon.check}</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className={styles.settingsDivider} />
          <div className={styles.settingsSection}>
            <div className={styles.settingsSectionLabel}>Text size</div>
            {TEXT_SCALES.map((s) => {
              const isActive = textScale === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => TextScaleStore.set(s.id)}
                  className={`${styles.paletteOption} ${isActive ? styles.paletteOptionActive : ''}`}
                >
                  <span style={{ flex: 1 }}>{s.label}</span>
                  {isActive && <span className="t2">{Icon.check}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Persistent top-bar toggle for presentation mode — enlarges all UI text for
 *  readability when sharing the app in a meeting tab. Lives in every TopBar. */
export function PresentationToggle() {
  const on = usePresentationMode();
  return (
    <IconButton
      icon={Icon.present}
      active={on}
      onClick={() => PresentationStore.toggle()}
      title={on ? 'Presentation mode on — larger text (click to exit)' : 'Presentation mode — larger text for screen sharing'}
    />
  );
}

export function TopBar({
  left,
  crumbs,
  title,
  titleIcon,
  sub,
  right,
}: {
  left?: ReactNode;
  /** Trail rendered above the title. */
  crumbs?: Crumb[];
  title: ReactNode | null;
  titleIcon?: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className={`${styles.topBar} ${left ? styles.topBarWithLead : ''}`}>
      {left && <div className={styles.topBarLead}>{left}</div>}
      <div className={styles.topBarRow}>
        <div className={styles.topBarLeft}>
          {crumbs && crumbs.length > 0 && <Breadcrumb crumbs={crumbs} marginBottom={4} />}
          {typeof title === 'string' ? (
            <div className={styles.topBarTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {titleIcon && <span style={{ display: 'inline-flex', color: 'var(--rt-t2)', flexShrink: 0 }}>{titleIcon}</span>}
              {title}
            </div>
          ) : (
            title
          )}
        </div>
        <div className={styles.topBarRight}>
          {right && <div className={styles.topBarActions}>{right}</div>}
          <div className={right ? styles.topBarPaletteDivider : styles.topBarPalette} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BackupControl />
            <PresentationToggle />
            <SettingsPanel />
          </div>
        </div>
      </div>
      {sub && <div className={styles.topBarSub}>{sub}</div>}
    </div>
  );
}

export function Brand() {
  return (
    <div className={styles.brand}>
      <div className={styles.brandLogo} />
      <span className={styles.brandLabel}>Release Tracker</span>
    </div>
  );
}

/** Offered auto-sync cadences (minutes). 0 = off, the default. */
const AUTO_SYNC_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Off' },
  { value: 10, label: '10 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '60 min' },
];

/**
 * The release header's connector cluster: a split Pull control and a Push button.
 *
 * These were once three separate top-bar buttons whose combined 310px was mostly
 * idle state, then one menu holding everything. The menu over-corrected. Its face
 * was a noun — a freshness readout — while every verb lived a click inside it, so
 * the two actions a connector release runs constantly both cost a click to
 * discover and a click to do. And Push, shown only while dirty, still popped in
 * and out; it had merely moved somewhere less predictable, shifting Pull down a
 * row as it came and went.
 *
 * So: the readout keeps its width but gains the verb it was already implying —
 * click the face to pull, the caret for cadence, which is set-once configuration
 * and does belong in a menu. Push stands on its own, always rendered and disabled
 * when clean, which is what actually stops it moving. The pending count rides on
 * Push, where it means something, rather than on a control that talks about pulls.
 */
export function SyncControls({
  release,
  onSync,
  onPush,
}: {
  release: Plan;
  onSync: () => void | Promise<void>;
  onPush: () => void | Promise<void>;
}) {
  const { openModal } = useApp();
  const dirtyCount = useStore((s) => selDirtyCount(s, release.id));
  const narrow = useNarrowChrome();
  const [busy, setBusy] = useState(false);
  if (!release.connector) return null;

  const sync = release.sync;
  const ok = sync?.state === 'ok' && sync.lastISO;
  const err = sync?.state === 'error';
  const cadence = release.autoSyncMinutes ?? 0;

  const label = busy ? 'Pulling…' : ok ? `Synced ${relTime(sync!.lastISO!)}` : err ? 'Sync failed' : 'Sync';
  const color = busy ? undefined : err ? statusVars('Blocked').text : ok ? statusVars('Complete').text : undefined;

  const pull = async () => {
    if (busy) return;
    setBusy(true);
    try { await onSync(); } finally { setBusy(false); }
  };

  return (
    <>
      <Menu
        label={label}
        icon={Icon.sync}
        sm
        primary={{
          onSelect: pull,
          disabled: busy,
          title: err && sync?.message ? `${sync.message} — click to retry` : 'Pull the latest from the connector',
        }}
        title="Automatic pull cadence"
        style={color ? { color } : undefined}
        actions={AUTO_SYNC_OPTIONS.map((o) => ({
          key: `auto-${o.value}`,
          section: 'Automatic pull',
          label: o.value === 0 ? 'Off' : `Every ${o.label}`,
          checked: cadence === o.value,
          onSelect: () => getActions().setAutoSync(release.id, o.value || null),
        }))}
      />
      {/* The label stays "Push" whether or not anything is pending: a count lives in
          the badge, so the button never changes width and never moves its neighbours. */}
      <PButton
        variant="subtle"
        sm
        icon={Icon.push}
        disabled={dirtyCount === 0}
        onClick={() => openModal({ type: 'pushReview', releaseId: release.id, onConfirm: onPush })}
        title={
          dirtyCount === 0
            ? 'No local changes to push'
            : `Review ${dirtyCount} local edit${dirtyCount !== 1 ? 's' : ''} before sending to the connector`
        }
      >
        {!narrow && 'Push'}
        {dirtyCount > 0 && (
          <span className={styles.dirtyBadge} title={`${dirtyCount} pending change${dirtyCount !== 1 ? 's' : ''}`}>
            {dirtyCount}
          </span>
        )}
      </PButton>
    </>
  );
}

/** "New work item" button. Always shown for local releases. For connector
 *  releases it's shown only when the connector advertises a create capability
 *  (`creatable.item.types`); otherwise it's hidden — items are owned externally. */
export function NewItemButton({
  release,
  onClick,
  icon = Icon.item,
}: {
  release: Plan;
  onClick: () => void;
  icon?: ReactNode;
}) {
  const meta = useConnectorMeta(release.connector?.type);
  if (release.connector && connectorCreateTypes(meta).length === 0) return null;
  return (
    <PButton sm icon={icon} onClick={onClick}>
      New work item
    </PButton>
  );
}

/**
 * The TopBar action cluster shared by every screen inside a release (sprint,
 * work stream, backlog, unassigned), in both densities.
 *
 * Every one of these screens used to spell this cluster out for itself, and they
 * had drifted: the work-stream table had lost its Share button, and the sprint
 * screens carried a `SprintTopActions` variant that the others didn't. `leading`
 * is the only genuine per-screen difference (the sprint screens put an
 * edit-sprint button first), so it's the only thing passed in.
 *
 * Connector controls go through SyncControls rather than the ad-hoc Sync and Push
 * buttons these screens each used to carry, which reported freshness in a
 * different format from the release header and made Push pop in and out of the
 * row as the dirty count crossed zero.
 */
export function ReleaseActions({
  release,
  leading,
  onPush,
  onSync,
  onNewItem,
  newItemIcon,
  onNavigateToBacklog,
}: {
  release: Plan;
  /** The Backlog destination. Omitted on the backlog itself, the one release
   *  screen it would point back at. */
  onNavigateToBacklog?: () => void;
  /** Screen-specific actions, rendered before the shared ones. */
  leading?: ReactNode;
  onPush: () => void | Promise<void>;
  onSync: () => void | Promise<void>;
  onNewItem: () => void;
  newItemIcon?: ReactNode;
}) {
  return (
    <>
      {onNavigateToBacklog && (
        <PButton variant="subtle" sm icon={Icon.backlog} onClick={onNavigateToBacklog} title="All incomplete work on this plan">
          Backlog
        </PButton>
      )}
      {leading}
      <ShareButton release={release} />
      <SyncControls release={release} onSync={onSync} onPush={onPush} />
      <NewItemButton release={release} onClick={onNewItem} icon={newItemIcon} />
    </>
  );
}

/** The edit-sprint action that leads the cluster on the two sprint screens.
 *  Connector releases own the sprint itself, so only days off is editable. */
export function EditSprintButton({ release, onEditSprint }: { release: Plan; onEditSprint: () => void }) {
  return release.connector ? (
    <PButton variant="subtle" sm icon={Icon.cal} onClick={onEditSprint}>
      Days off
    </PButton>
  ) : (
    <PButton variant="subtle" sm icon={Icon.sprint} onClick={onEditSprint}>
      Edit sprint
    </PButton>
  );
}

/** The screen for an id that names nothing. An id that USED to name a release —
 *  retired when its team's plan took over (schema v34) — redirects to the same
 *  screen of that team's plan instead, so old links and bookmarks keep working. */
export function NotFound({ label }: { label: string }) {
  const navigate = useNavigate();
  return (
    <div className={`screen ${styles.notFound}`}>
      <div className={styles.notFoundLabel}>{label}</div>
      <PButton icon={Icon.chevLeft} onClick={() => navigate('/')}>
        Back to home
      </PButton>
    </div>
  );
}
