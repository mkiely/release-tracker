// localStorage persistence for the domain state — the seam a real backend would
// slot behind. Reads migrate forward on the way in; writes are whole-state and
// fire on every action (the state is small enough that this is cheaper than
// tracking dirty slices). Storage access goes through store/local.ts.

import type { AppState } from '../types';
import { SCHEMA_VERSION } from '../types';
import { seed } from '../lib/seed';
import { migrate, stampSprints, type PersistedState } from './migrate';
import { DEVICE_PREFIX, SAVED_AT_KEY, localSavedAt, readLocal, removeLocal, writeLocal, type WriteOptions } from './local';
import { kb, logInfo, logWarn } from './log';
import { defaultSeedChoice, finishSeedChoice, needsSeedChoice, type SeedChoice } from './seedChoice';
import { FacetPrefs } from './facetPrefs';
import { ExportScopePrefs } from './exportScope';

export const LS_KEY = 'release-tracker:v1';

/**
 * The domain blob exactly as a release-scoped build (schema v33 or earlier) left it,
 * kept when this build first upgrades it. The seed choice keeps one release per team
 * and the rest of their history isn't carried forward, so this copy is the way back
 * to it. Nothing reads it; it is
 * written once and left for a person (or a future tool) to recover from. It lives in
 * the app's namespace, so the durable backup holds a copy too.
 */
export const LEGACY_V33_KEY = 'release-tracker:legacy-v33';

/** Set when this browser's data started as the app's seed rather than the user's. */
const SEEDED_KEY = `${DEVICE_PREFIX}seeded`;

/** Read persisted state from localStorage, migrating it forward if needed.
 *  Falls back to fresh seed data on a missing/corrupt/too-old store. */
export function load(): AppState {
  // The persisted "on-build only" lens was replaced by ephemeral stream facets.
  removeLocal('release-tracker:buildFilter', { quiet: true });
  const raw = readLocal(LS_KEY);
  try {
    if (raw) {
      // Parsed JSON of unknown vintage — only `version` can be trusted until
      // migrate has walked it forward.
      const p = JSON.parse(raw) as PersistedState;
      // Keep the pre-team-model original before anything can overwrite it — the
      // first persist after this load replaces LS_KEY with the v34 shape.
      if (typeof p?.version === 'number' && p.version <= 33) {
        writeLocal(LEGACY_V33_KEY, raw, { quiet: true });
        logInfo('storage', `kept the schema v${p.version} original under ${LEGACY_V33_KEY} before moving releases to teams`);
      }
      let current = p?.version === SCHEMA_VERSION ? (p as unknown as AppState) : p && migrate(p);
      // Nothing to choose (every team has at most one release): finish the move now
      // rather than showing a screen with one answer on it.
      if (current?.awaitingSeed && !needsSeedChoice(current.awaitingSeed)) {
        current = adoptSeedChoice(current, defaultSeedChoice(current.awaitingSeed));
      }
      if (current) {
        const from = p.version === SCHEMA_VERSION ? '' : `, migrated from schema v${p.version}`;
        logInfo('storage', `loaded from this browser (${kb(raw.length)}, schema v${SCHEMA_VERSION}${from})`, {
          teams: current.teams.length,
          awaitingSeedChoice: !!current.awaitingSeed,
          items: current.items.length,
          lastChanged: localSavedAt(),
        });
        adoptUnstampedData();
        // Freeze any sprint that has started since the last load (lazy stamp-on-start)
        // and take today's reading of the ones underway.
        return stampSprints(current);
      }
      logWarn('storage', `saved data has schema v${p?.version}, which this build can't read — starting from demo data`);
    } else {
      logInfo('storage', 'nothing saved in this browser — starting from demo data');
    }
  } catch {
    logWarn('storage', 'saved data is corrupt — starting from demo data');
  }
  writeLocal(SEEDED_KEY, '1');
  // Seed builds sprints with null baselines; stamp the ones already underway.
  return stampSprints(seed());
}

/**
 * Data saved before change stamps existed carries none, which would make it look
 * exactly like a freshly wiped browser — and the backup restores over those without
 * asking. Stamp it, so a backup that differs is a conflict the user settles rather
 * than a silent replacement. Seeded data is exempt: there's nothing of the user's
 * in it to protect, and it should give way to a real backup.
 */
function adoptUnstampedData() {
  if (localSavedAt() === null && readLocal(SEEDED_KEY) === null) {
    writeLocal(SAVED_AT_KEY, new Date().toISOString());
    logInfo('storage', 'marked existing data as changed here (it predates change tracking), so a backup can never silently replace it');
  }
}

/** Write the data slice to localStorage. Silently no-ops if storage is unavailable.
 *  Pass `{ quiet: true }` for a write that isn't a user change (see local.ts). */
export function persist(state: AppState, opts?: WriteOptions) {
  writeLocal(LS_KEY, JSON.stringify(state), opts);
}

/**
 * Finish the move to team-owned plans with the user's (or the default) choice, and
 * carry each chosen release's per-release preferences — facet selections, export
 * scope — over to its team, since a release id no longer names a screen. Those live
 * in their own keys, outside the domain blob, which is why this isn't pure.
 */
export function adoptSeedChoice(state: AppState, choice: SeedChoice): AppState {
  const { state: next, seeded } = finishSeedChoice(state, choice);
  for (const [releaseId, teamId] of Object.entries(seeded)) {
    if (releaseId === teamId) continue;
    FacetPrefs.rename(releaseId, teamId);
    ExportScopePrefs.rename(releaseId, teamId);
  }
  return next;
}
