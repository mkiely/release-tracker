// The application store: domain state (teams and their plans, work items) plus the
// actions that mutate it. State is treated immutably so React re-renders
// correctly, and every action persists through to localStorage.
//
// This module is only the wiring. The parts live next to it and are re-exported
// here, so `store/store` remains the single import site for the rest of the app:
//
//   migrate.ts    schema migrations + the stamp-on-start trigger
//   storage.ts    load/persist of the domain blob, through local.ts
//   actions.ts    every mutation, against an ActionContext
//   selectors.ts  pure lookups over a state snapshot
//
// Persistence underneath: local.ts is the only door to localStorage, and backup.ts
// mirrors the whole namespace to work-truck when it's running (docs/backup.md).

import { create } from 'zustand';
import type { AppState, Member } from '../types';
import { createActions, type Actions } from './actions';
import { load, persist } from './storage';
import { stampSprints } from './migrate';
import { getBackup } from './backup';

export { migrate, stampBlockedSince, stampSprintReadings, stampSprints, stampStartedSprints } from './migrate';
export { LEGACY_V33_KEY, LS_KEY, load, persist } from './storage';
export type { ActionContext, Actions, ConnectorItemDraft, PushOutcome, SyncOutcome } from './actions';
export {
  selBacklogItems,
  selDirtyCount,
  selItem,
  selItemsFor,
  selItemsForStream,
  selRelease,
  selReleases,
  selTeam,
  selUnassignedItems,
} from './selectors';

/** The Zustand store value: the persisted {@link AppState} plus the {@link Actions}
 *  that mutate it. Components select slices via {@link useStore}. */
type StoreState = AppState & { actions: Actions };

/** Shallow-clone the data slice for an immutable update — drops `actions`, which
 *  is behavior, not state, and must never be persisted. */
function snapshot(s: StoreState): AppState {
  return { version: s.version, teams: s.teams, items: s.items, builds: s.builds, meta: s.meta, awaitingSeed: s.awaitingSeed };
}

/** The application store. Initialized from {@link load} (and written back on first
 *  run), then every action persists through its ActionContext. This is the seam a
 *  real backend would slot behind in place of localStorage + the sync client. */
export const useStore = create<StoreState>((set, get) => {
  const initial = load();
  // Write back the first-run seed (or a migrated blob) — quietly, because the app
  // did this, not the user. A stamped seed would look newer than a real backup.
  persist(initial, { quiet: true });

  const actions = createActions({
    snapshot: () => snapshot(get()),
    // Every write is observed: a sprint that started since load gets its baseline,
    // and an underway sprint's reading follows edits made in this session — a local
    // release has no sync to observe it otherwise. Actions stay unaware of it.
    replace: (next) => {
      const stamped = stampSprints(next);
      persist(stamped);
      set({ ...stamped });
    },
  });

  // Back up straight after a pull or push rather than after the usual quiet period.
  // A push clears dirty flags; a backup taken before that lands would restore them as
  // still pending. This refreshes the backup file only — it sends nothing anywhere else.
  const { syncRelease, pushRelease } = actions;
  actions.syncRelease = async (id) => {
    try {
      return await syncRelease(id);
    } finally {
      void getBackup()?.flushNow('after pull');
    }
  };
  actions.pushRelease = async (id) => {
    try {
      return await pushRelease(id);
    } finally {
      void getBackup()?.flushNow('after push');
    }
  };

  return { ...initial, actions };
});

// Non-reactive accessors — for reading state / firing actions outside React
// render (event handlers, drag-and-drop, async flows) without subscribing.
export const getState = () => useStore.getState();
export const getActions = () => useStore.getState().actions;

export type { Member };
