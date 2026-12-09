import { useEffect, useState } from 'react';
import { planPath } from '../lib/routes';
import { useNavigate } from 'react-router-dom';
import { selItemsFor, selPlans, selTeam, useStore, getActions } from '../store/store';
import { connectorLabel, syncClient, type ConnectorMeta } from '../sync/client';
import { useApp } from '../app-context';
import type { Plan, Team } from '../types';
import type React from 'react';

export interface ReleaseCardData {
  release: Plan;
  team: Team | undefined;
  itemCount: number;
  doneRatio: number;
  connLabel: string | null;
}

export interface HomeViewProps {
  releases: ReleaseCardData[];
  name: string;
  connectors: ConnectorMeta[];
  connType: string;
  meta: ConnectorMeta | undefined;
  config: Record<string, string>;
  canCreate: boolean;
  isDev: boolean;
  onSetName: (v: string) => void;
  onSetConnType: (v: string) => void;
  onSetConfig: (key: string, value: string) => void;
  onCreate: () => void;
  onLoadDemo: () => void;
  onDeleteRelease: (e: React.MouseEvent, release: Plan) => void;
  onNavigateToRelease: (id: string) => void;
  onNavigateToTeams: () => void;
  onNavigateToPortfolio: () => void;
}

/** View model for the home screen: a card per team plan with its derived
 *  completion, and the connect-a-team form state. A plan only starts from a
 *  connector — without one the app runs on demo data alone (docs/team-timeline.md).
 *  Owns all store access so HomeView stays a pure function of its props. */
export function useHomeView(): HomeViewProps {
  const st = useStore();
  const navigate = useNavigate();
  const { openModal } = useApp();

  const [name, setName] = useState('');
  const [connectors, setConnectors] = useState<ConnectorMeta[]>([]);
  const [connType, setConnType] = useState('');
  const [config, setConfig] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    syncClient
      .listConnectors()
      .then((cs) => {
        if (!alive) return;
        setConnectors(cs);
        // A connector is required, so start on the first one rather than on nothing.
        setConnType((cur) => cur || cs[0]?.type || '');
      })
      .catch(() => alive && setConnectors([]));
    return () => {
      alive = false;
    };
  }, []);

  const meta = connectors.find((c) => c.type === connType);
  const configComplete = !meta || meta.configFields.every((f) => !f.required || config[f.key]?.trim());
  const canCreate = !!name.trim() && !!meta && configComplete;

  const releases: ReleaseCardData[] = selPlans(st).map((r) => {
    const team = selTeam(st, r.id);
    const items = selItemsFor(st, r.id);
    const done = items.length ? items.filter((i) => i.status === 'Complete').length / items.length : 0;
    return {
      release: r,
      team,
      itemCount: items.length,
      doneRatio: done,
      connLabel: r.connector ? connectorLabel(r.connector.type) : null,
    };
  });

  const onCreate = () => {
    if (!meta) return;
    const r = getActions().connectTeam({ name: name.trim(), connector: { type: connType, config } });
    navigate(planPath(r.id));
  };

  return {
    releases,
    name,
    connectors,
    connType,
    meta,
    config,
    canCreate,
    isDev: import.meta.env.DEV,
    onSetName: setName,
    onSetConnType: setConnType,
    onSetConfig: (key, value) => setConfig((c) => ({ ...c, [key]: value })),
    onCreate,
    onLoadDemo: () => getActions().reset(),
    onDeleteRelease: (e, r) => {
      e.stopPropagation();
      openModal({
        type: 'confirm',
        title: 'Clear plan',
        body: `Clear ${r.name}'s plan? Its sprints, work streams and every work item will be removed; the team and its roster stay. This cannot be undone.`,
        confirmLabel: 'Clear plan',
        onConfirm: () => getActions().deleteRelease(r.id),
      });
    },
    onNavigateToRelease: (id) => navigate(planPath(id)),
    onNavigateToTeams: () => navigate('/teams'),
    onNavigateToPortfolio: () => navigate('/portfolio'),
  };
}
