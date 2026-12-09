// How many ended sprints a team plan keeps in view before folding the rest into
// History (docs/team-timeline.md, decision 4). One global preference, not one per
// team: it describes how the user reads a plan, not anything about the team.

import { createPersistedStore } from './persisted';

/** The choices offered in Settings. */
export const HISTORY_WINDOW_OPTIONS = [1, 2, 3, 4] as const;
export const DEFAULT_HISTORY_WINDOW = 2;

export const HistoryWindowStore = createPersistedStore<number>({
  key: 'release-tracker:historyWindow',
  initial: DEFAULT_HISTORY_WINDOW,
  parse: (raw) => {
    const n = Number(raw);
    return (HISTORY_WINDOW_OPTIONS as readonly number[]).includes(n) ? n : undefined;
  },
});

export const useHistoryWindow = HistoryWindowStore.use;
