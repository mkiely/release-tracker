import { useState } from 'react';
import { getActions, useStore } from '../store/store';
import { defaultSeedChoice, seedCandidates, type SeedChoice } from '../store/seedChoice';
import { connectorLabel } from '../sync/client';
import { fmtShort } from '../lib/dates';
import type { AwaitingSeed, Release } from '../types';

/** One release a team could continue from, as the choice screen describes it. */
export interface SeedOption {
  id: string;
  name: string;
  /** "12 Aug – 3 Nov", or null for a release with no sprints. */
  dates: string | null;
  sprintCount: number;
  /** Sprints with a recorded reading: the history that moves only if this is picked. */
  observedCount: number;
  itemCount: number;
  connLabel: string | null;
}

/** One team's choice. */
export interface SeedGroup {
  key: string;
  /** The team's name, or the release's for a release with no team. */
  title: string;
  /** True when the release had no team and becomes one of its own. */
  newTeam: boolean;
  options: SeedOption[];
  selectedId: string | null;
}

export interface SeedChoiceViewProps {
  groups: SeedGroup[];
  onPick: (groupKey: string, releaseId: string) => void;
  onConfirm: () => void;
}

const dateRange = (r: Release): string | null =>
  r.sprints.length ? `${fmtShort(r.sprints[0].startISO)} – ${fmtShort(r.sprints[r.sprints.length - 1].endISO)}` : null;

/**
 * View model for the one-time seed choice: for each team, which of its releases its
 * plan continues from (docs/team-timeline.md "Migration"). Only shown when some team
 * has more than one release; otherwise the default is applied on load. The most
 * recent release starts selected, so confirming without touching anything is the
 * sensible outcome.
 */
export function useSeedChoiceView(awaiting: AwaitingSeed): SeedChoiceViewProps {
  const [choice, setChoice] = useState<SeedChoice>(() => defaultSeedChoice(awaiting));
  const items = useStore((s) => s.awaitingSeed?.items ?? awaiting.items);

  const groups: SeedGroup[] = seedCandidates(awaiting).map((g) => ({
    key: g.key,
    title: g.team?.name ?? g.releases[0]?.name ?? 'Team',
    newTeam: g.team === null,
    selectedId: choice[g.key] ?? null,
    options: g.releases.map((r) => ({
      id: r.id,
      name: r.name,
      dates: dateRange(r),
      sprintCount: r.sprints.length,
      observedCount: r.sprints.filter((sp) => sp.opening || sp.closing).length,
      itemCount: items.filter((i) => i.releaseId === r.id).length,
      connLabel: r.connector ? connectorLabel(r.connector.type) : null,
    })),
  }));

  return {
    groups,
    onPick: (groupKey, releaseId) => setChoice((c) => ({ ...c, [groupKey]: releaseId })),
    onConfirm: () => getActions().chooseSeeds(choice),
  };
}
