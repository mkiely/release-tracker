import { usePortfolioView } from '../hooks/usePortfolioView';
import { PortfolioView } from '../views/PortfolioView';

export function Portfolio() {
  return <PortfolioView {...usePortfolioView()} />;
}
