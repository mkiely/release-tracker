import { useNavigate, useParams } from 'react-router-dom';
import { backlogPath, planPath } from '../lib/routes';
import { selPlan, selItemsForStream, selTeam, useStore } from '../store/store';
import { useApp } from '../app-context';
import { activeSprint, sumPoints, type StreamForecast, type StreamHealth, type StreamRunway } from '../lib/derive';
import { assessStream } from '../lib/streamAssessment';
import { applyFacets, buildFacetGroups, catalogItemFacets, isAnyFacetActive, pointsFacet, statusFacet, typeFacet } from '../lib/facets';
import type { FacetGroup } from '../lib/facets';
import { useFacetSelections } from './useFacets';
import { useItemSearch, type ItemSearch } from './useItemSearch';
import { matchesQuery } from '../lib/search';
import type { Plan, Team, WorkItem, WorkStream } from '../types';

export interface WorkStreamViewProps {
  release: Plan;
  workStream: WorkStream;
  team: Team | undefined;
  allItems: WorkItem[];
  filteredItems: WorkItem[];
  activeSprintId: string | null;
  totalItemCount: number;
  totalPts: number;
  facetGroups: FacetGroup<WorkItem>[];
  isFiltered: boolean;
  /** Forward capacity-fit verdict for this stream, assessed against the whole
   *  release so it matches the row that linked here. */
  forecast: StreamForecast;
  /** Carries the unpointed count the assessment chips flag. */
  health: StreamHealth;
  /** Forward planning-runway verdict — the inverse question. */
  runway: StreamRunway;
  /** Opens this stream's assessment detail. */
  onOpenHealth: () => void;
  /** Opens this stream's settings (engineers required, planning status, freeze). */
  onEditStream: () => void;
  onHome: () => void;
  onBack: () => void;
  onOpenTeam: () => void;
  onNewItem: () => void;
  onOpenItem: (itemId: string) => void;
  search: ItemSearch;
  onToggleFacet: (facetKey: string, value: string) => void;
  onClearFilters: () => void;
  onSync: () => void;
  onPush: () => void;
  onNavigateToBacklog: () => void;
  notify: (msg: string) => void;
}

/** View model for one work stream across the release: its items, the facets that
 *  filter them, and the active sprint. Returns null when the release or stream id
 *  doesn't resolve. */
export function useWorkStreamView(): WorkStreamViewProps | null {
  const st = useStore();
  const navigate = useNavigate();
  const { openModal, onSync, onPush, notify } = useApp();
  const { id = '', wsId = '' } = useParams();

  const facetState = useFacetSelections(wsId);
  const search = useItemSearch(wsId);

  const r = selPlan(st, id);
  const ws = r?.workStreams.find((w) => w.id === wsId);
  if (!r || !ws) return null;

  const items = selItemsForStream(st, r.id, ws.id);
  const team = selTeam(st, r.id);
  const allItems = st.items.filter((i) => i.teamId === r.id);
  const act = activeSprint(r);
  const totalPts = sumPoints(items);

  const facetGroups = buildFacetGroups(
    [statusFacet(), typeFacet(), pointsFacet(), ...catalogItemFacets(r.catalog)],
    items,
    facetState.selections,
  );
  const filteredItems = applyFacets(items, facetGroups).filter((i) => matchesQuery(i, search.query));
  const isFiltered = isAnyFacetActive(facetGroups) || search.query.trim() !== '';

  // Assessed across the release, not just this stream: contention is a release-level
  // figure, so a stream viewed on its own must still read against the same demand
  // pool the release screen showed.
  const assessed = assessStream(r, team, allItems, ws.id)!;

  return {
    release: r,
    workStream: ws,
    team,
    allItems,
    filteredItems,
    activeSprintId: act ? act.id : null,
    totalItemCount: items.length,
    totalPts,
    facetGroups,
    isFiltered,
    forecast: assessed.forecast,
    health: assessed.health,
    runway: assessed.runway,
    onOpenHealth: () => openModal({ type: 'streamHealth', releaseId: id, wsId: ws.id }),
    onEditStream: () => openModal({ type: 'stream', releaseId: id, wsId: ws.id }),
    onHome: () => navigate('/'),
    onBack: () => navigate(planPath(id)),
    onOpenTeam: () => { if (r.id) openModal({ type: 'team', teamId: r.id }); },
    onNewItem: () => openModal({ type: r.connector ? 'connectorItem' : 'item', releaseId: id, presetStreamId: ws.id }),
    onOpenItem: (itemId) => openModal({ type: 'itemDetail', itemId }),
    onToggleFacet: facetState.toggle,
    search,
    onClearFilters: () => {
      facetState.clear();
      search.setQuery('');
    },
    onSync: () => onSync(id),
    onPush: () => onPush(id),
    onNavigateToBacklog: () => navigate(backlogPath(id)),
    notify,
  };
}
