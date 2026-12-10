import { useState } from 'react';
import { planPath } from '../lib/routes';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import { todayISO } from '../lib/dates';
import { portfolio, type PlanDigest } from '../lib/portfolio';
import type { Team } from '../types';
import { usePortfolioLink } from '../components/SummaryLinkButton';

export interface PortfolioViewProps {
  plans: PlanDigest[];
  teams: Team[];
  /** The team the screen is narrowed to; null for every team. */
  teamId: string | null;
  onBack: () => void;
  onSetTeam: (teamId: string | null) => void;
  onOpenPlan: (teamId: string) => void;
  /** Copy a portfolio summary link of exactly what is shown. */
  onCopySummary: () => void;
}

/** View model for the portfolio screen: every team's plan digested
 *  (lib/portfolio.ts), optionally narrowed to one team. Owns the store access so
 *  PortfolioView stays a pure function of its props. */
export function usePortfolioView(): PortfolioViewProps {
  const st = useStore();
  const navigate = useNavigate();
  const [teamId, setTeamId] = useState<string | null>(null);
  const plans = portfolio(st, todayISO(), teamId);
  const onCopySummary = usePortfolioLink(plans, teamId, teamId ? st.teams.find((t) => t.id === teamId)?.name ?? 'Portfolio' : 'All teams');
  return {
    plans,
    teams: st.teams,
    teamId,
    onBack: () => navigate('/'),
    onSetTeam: setTeamId,
    onOpenPlan: (id) => navigate(planPath(id)),
    onCopySummary,
  };
}
