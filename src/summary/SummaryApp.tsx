// The standalone summary viewer's root. Entirely stateless with respect to the
// main app: it reads a snapshot from the URL hash, remembers it locally, and
// renders either that snapshot or the library of remembered ones. No store, no
// router, no connector knowledge — it runs as a static page (e.g. a GitHub Page).

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { SnapshotPayload } from '../lib/releaseSnapshot';
import { SNAPSHOT_PARAM, decodeSnapshot } from '../lib/releaseSnapshot';
import type { PortfolioPayload } from '../lib/portfolioSnapshot';
import { PORTFOLIO_PARAM, decodePortfolio } from '../lib/portfolioSnapshot';
import { supportsUrlCodec } from '../lib/urlCodec';
import { ThemeStore, THEMES, useTheme } from '../store/theme';
import { TEXT_SCALES, TextScaleStore, useTextScale } from '../store/textScale';
import { SegmentedToggle } from '../components/SegmentedToggle';
import { fmtLong } from '../lib/dates';
import { Icon } from '../components/Icon';
import { forgetPortfolio, forgetSummary, listPortfolios, listSummaries, rememberPortfolio, rememberSummary } from './library';
import { SummaryView } from './SummaryView';
import { PortfolioSummaryView } from './PortfolioSummaryView';
import styles from './summary.module.css';

/** What a link (or a pasted value) opens: a release summary or a portfolio. */
type Opened = { kind: 'release'; payload: SnapshotPayload } | { kind: 'portfolio'; payload: PortfolioPayload };
/** Which remembered item is on screen. */
type OpenRef = { kind: 'release' | 'portfolio'; id: string };

const hasLinkParam = (hash: string) => hash.includes(`${SNAPSHOT_PARAM}=`) || hash.includes(`${PORTFOLIO_PARAM}=`);

/** Parse an `#s=` (release) or `#p=` (portfolio) fragment, or null. Tolerates a
 *  leading `#` and other hash params in any order. */
async function openedFromHash(hash: string): Promise<Opened | null> {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const s = params.get(SNAPSHOT_PARAM);
  if (s) {
    const payload = await decodeSnapshot(s);
    return payload ? { kind: 'release', payload } : null;
  }
  const p = params.get(PORTFOLIO_PARAM);
  if (p) {
    const payload = await decodePortfolio(p);
    return payload ? { kind: 'portfolio', payload } : null;
  }
  return null;
}

/** Remember an opened link and say where it lives. */
function remember(o: Opened): OpenRef {
  if (o.kind === 'release') return { kind: 'release', id: rememberSummary(o.payload).summaryId };
  return { kind: 'portfolio', id: rememberPortfolio(o.payload).portfolioId };
}

/** Cycle to the next theme (light ↔ dark is the common case; the full palette is
 *  available in the app itself). Keeps the viewer honest to the app's tokens. */
function ThemeToggle() {
  const theme = useTheme();
  const isDark = THEMES.find((t) => t.id === theme)?.dark ?? false;
  return (
    <button
      type="button"
      className={styles.iconBtn}
      title={isDark ? 'Switch to light' : 'Switch to dark'}
      onClick={() => ThemeStore.set(isDark ? 'light' : 'dark')}
    >
      {isDark ? Icon.sun : Icon.moon}
    </button>
  );
}

/** The same presets as the app's settings panel, sharing its persisted choice and its
 *  one --rt-type-scale lever, so every size in the viewer scales together. Short labels
 *  because it sits in the top bar; the full names are the tooltips. */
const SIZE_LABEL = { sm: 'A-', md: 'A', lg: 'A+', xl: 'A++' } as const;
function TextSizeControl() {
  const scale = useTextScale();
  return (
    <SegmentedToggle
      ariaLabel="Text size"
      value={scale}
      onChange={TextScaleStore.set}
      options={TEXT_SCALES.map((s) => ({ value: s.id, label: SIZE_LABEL[s.id], title: `Text size: ${s.label}` }))}
    />
  );
}

/** Subscribe to the library so removing a summary re-renders the index. A trivial
 *  external store: a version counter bumped whenever the viewer mutates the library. */
let libVersion = 0;
const libListeners = new Set<() => void>();
function bumpLibrary() {
  libVersion++;
  libListeners.forEach((l) => l());
}
function useLibrary(): { summaries: SnapshotPayload[]; portfolios: PortfolioPayload[] } {
  // Re-render on every library mutation; the lists then read the fresh state.
  useSyncExternalStore(
    (cb) => {
      libListeners.add(cb);
      return () => libListeners.delete(cb);
    },
    () => libVersion,
    () => libVersion,
  );
  return { summaries: listSummaries(), portfolios: listPortfolios() };
}

/** Read a pasted string — a full link (`…#s=` or `…#p=`), a bare fragment, or the
 *  raw encoded value on its own, which is tried as a release summary and then as a
 *  portfolio (the two payload shapes can't be mistaken for each other). */
async function openedFromPaste(input: string): Promise<Opened | null> {
  const t = input.trim();
  const m = t.match(/[#?&]([sp])=([^&\s]+)/);
  if (m) return openedFromHash(`#${m[1]}=${m[2]}`);
  const release = await decodeSnapshot(t);
  if (release) return { kind: 'release', payload: release };
  const portfolio = await decodePortfolio(t);
  return portfolio ? { kind: 'portfolio', payload: portfolio } : null;
}

/** Paste a summary link (or just its encoded value) to load it without navigating —
 *  the escape hatch when a link is too long for the browser's address bar. */
function PasteLoader({ onLoad }: { onLoad: (o: Opened) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(false);

  const submit = async () => {
    const opened = await openedFromPaste(value);
    if (!opened) {
      setError(true);
      return;
    }
    setValue('');
    setError(false);
    onLoad(opened);
  };

  return (
    <div className={`card ${styles.pasteBox}`}>
      <span className="tag">Load from a link</span>
      <p className={styles.pasteHint}>
        Paste a summary link — or just its encoded value — to open it here. Useful when a link is too long for the
        browser’s address bar.
      </p>
      <textarea
        className={styles.pasteArea}
        value={value}
        rows={3}
        spellCheck={false}
        placeholder="https://…/summary.html#s=…   or the raw encoded value"
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(false);
        }}
      />
      {error && <span className={styles.pasteError}>That doesn’t look like a valid summary link.</span>}
      <button type="button" className={styles.pasteBtn} onClick={submit} disabled={!value.trim()}>
        Load summary
      </button>
    </div>
  );
}

function LibraryIndex({ onOpen }: { onOpen: (ref: OpenRef) => void }) {
  const { summaries, portfolios } = useLibrary();
  const handleLoad = (o: Opened) => {
    const ref = remember(o);
    bumpLibrary();
    onOpen(ref);
  };

  return (
    <>
      {portfolios.length > 0 && (
        <>
          <div className={styles.header}>
            <h1 className="t-title">Portfolios</h1>
            <div className={styles.headerMeta}>Remembered on this device · newest first</div>
          </div>
          <div className={styles.libList}>
            {portfolios.map((p) => {
              const n = p.teams.reduce((a, t) => a + t.releases.length, 0);
              return (
                <div key={p.portfolioId} className={`card ${styles.libRow}`} onClick={() => onOpen({ kind: 'portfolio', id: p.portfolioId })}>
                  <div className={styles.libMain}>
                    <span className={styles.libName}>Portfolio · {p.title}</span>
                    <span className={styles.libSub}>
                      {n} release{n === 1 ? '' : 's'} · generated {fmtLong(p.generatedAtISO.slice(0, 10))}
                    </span>
                  </div>
                  <div className={styles.libRight}>
                    <button
                      type="button"
                      className={styles.forget}
                      title="Forget this portfolio"
                      onClick={(e) => {
                        e.stopPropagation();
                        forgetPortfolio(p.portfolioId);
                        bumpLibrary();
                      }}
                    >
                      {Icon.trash}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      {summaries.length === 0 && portfolios.length === 0 ? (
        <div className={styles.empty}>
          <span className={styles.emptyTitle}>No summaries yet</span>
          <span>Open a summary link to view it here. Summaries you open are remembered on this device.</span>
        </div>
      ) : summaries.length === 0 ? null : (
        <>
          <div className={styles.header}>
            <h1 className="t-title">Release summaries</h1>
            <div className={styles.headerMeta}>Remembered on this device · newest first</div>
          </div>
          <div className={styles.libList}>
            {summaries.map((s) => (
              <div key={s.summaryId} className={`card ${styles.libRow}`} onClick={() => onOpen({ kind: 'release', id: s.summaryId })}>
                <div className={styles.libMain}>
                  <span className={styles.libName}>{s.name}</span>
                  <span className={styles.libSub}>
                    {s.teamName ? `${s.teamName} · ` : ''}
                    {s.dateRange} · generated {fmtLong(s.generatedAtISO.slice(0, 10))}
                  </span>
                </div>
                <div className={styles.libRight}>
                  <span className={styles.libPct}>{s.overall.completionPct}%</span>
                  <button
                    type="button"
                    className={styles.forget}
                    title="Forget this summary"
                    onClick={(e) => {
                      e.stopPropagation();
                      forgetSummary(s.summaryId);
                      bumpLibrary();
                    }}
                  >
                    {Icon.trash}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <PasteLoader onLoad={handleLoad} />
    </>
  );
}

export function SummaryApp() {
  // The snapshot in the URL, if any. Consumed once on mount: we remember it, then
  // strip the hash so a reload lands on the library rather than re-importing.
  const [openRef, setOpenRef] = useState<OpenRef | null>(null);
  const [invalidLink, setInvalidLink] = useState(false);
  const [unsupported, setUnsupported] = useState(false);

  // Captured during the first render, before the effect below strips the address
  // bar — so StrictMode's second invocation decodes the same value rather than an
  // already-emptied hash and misreporting a good link as invalid.
  const [linkHash] = useState(() => window.location.hash);

  // Whether a decode is still in flight. Seeded synchronously from the URL so the
  // first paint of an incoming link renders nothing rather than flashing the empty
  // library — decoding is async, so the payload isn't known during that first paint.
  const [pending, setPending] = useState(() => hasLinkParam(linkHash));

  useEffect(() => {
    if (!pending) return;
    if (!supportsUrlCodec()) {
      setUnsupported(true);
      setPending(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const opened = await openedFromHash(linkHash);
      if (cancelled) return;
      if (opened) {
        const ref = remember(opened);
        bumpLibrary();
        setOpenRef(ref);
        // Drop the (large) payload from the address bar; the summary now lives in the
        // local library and is addressed by id.
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } else {
        setInvalidLink(true);
      }
      setPending(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [pending, linkHash]);

  const { summaries, portfolios } = useLibrary();
  const open = useCallback((ref: OpenRef) => setOpenRef(ref), []);
  const back = useCallback(() => setOpenRef(null), []);

  const current =
    openRef?.kind === 'release' ? summaries.find((s) => s.summaryId === openRef.id) ?? null : null;
  const currentPortfolio =
    openRef?.kind === 'portfolio' ? portfolios.find((p) => p.portfolioId === openRef.id) ?? null : null;
  const hasSummary = (id: string) => summaries.some((s) => s.summaryId === id);

  return (
    <div className={`wf ${styles.page}`}>
      <div className={styles.topbar}>
        <span className={styles.brand}>{Icon.release} Release Tracker · Summary</span>
        <div className={styles.topbarControls}>
          <TextSizeControl />
          <ThemeToggle />
        </div>
      </div>

      {unsupported && !current && !currentPortfolio && (
        <div className={styles.empty}>
          <span className={styles.emptyTitle}>This browser is too old to open summary links</span>
          <span>
            Summaries are compressed with a feature added to browsers in 2023. Update your browser, or open the link in
            a current version of Chrome, Safari, Firefox or Edge.
          </span>
        </div>
      )}

      {invalidLink && !current && !currentPortfolio && (
        <div className={styles.empty}>
          <span className={styles.emptyTitle}>That summary link is invalid or expired</span>
          <span>The link may be truncated. Ask for a fresh one, or browse remembered summaries below.</span>
        </div>
      )}

      {/* Nothing renders while an incoming link decodes: showing the library first
          would flash "No summaries yet" at exactly the person who arrived with one. */}
      {pending ? null : current ? (
        <SummaryView snapshot={current} onBack={back} />
      ) : currentPortfolio ? (
        <PortfolioSummaryView
          portfolio={currentPortfolio}
          onBack={back}
          hasSummary={hasSummary}
          onOpenSummary={(id) => open({ kind: 'release', id })}
        />
      ) : (
        <LibraryIndex onOpen={open} />
      )}
    </div>
  );
}
