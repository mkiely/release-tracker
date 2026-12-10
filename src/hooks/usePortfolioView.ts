import { useState } from 'react';
import { planPath } from '../lib/routes';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import { todayISO } from '../lib/dates';
import { portfolio, type PortfolioTeam } from '../lib/portfolio';
import type { Team } from '../types';
import { usePortfolioLink } from '../components/SummaryLinkButton';

export interface PortfolioViewProps {
  groups: PortfolioTeam[];
  teams: Team[];
  /** The team the screen is narrowed to; null for every team. */
  teamId: string | null;
  releaseCount: number;
  onBack: () => void;
  onSetTeam: (teamId: string | null) => void;
  onOpenRelease: (releaseId: string) => void;
  /** Copy a portfolio summary link of exactly what is shown. */
  onCopySummary: () => void;
}

/** View model for the portfolio screen: every release digested (lib/portfolio.ts)
 *  and grouped by team, optionally narrowed to one team. Owns the store access so
 *  PortfolioView stays a pure function of its props. */
export function usePortfolioView(): PortfolioViewProps {
  const st = useStore();
  const navigate = useNavigate();
  const [teamId, setTeamId] = useState<string | null>(null);
  const groups = portfolio(st, todayISO(), teamId);
  const onCopySummary = usePortfolioLink(groups, teamId, teamId ? st.teams.find((t) => t.id === teamId)?.name ?? 'Portfolio' : 'All teams');
  return {
    groups,
    teams: st.teams,
    teamId,
    releaseCount: groups.reduce((a, g) => a + g.releases.length, 0),
    onBack: () => navigate('/'),
    onSetTeam: setTeamId,
    onOpenRelease: (id) => navigate(planPath(id)),
    onCopySummary,
  };
}
