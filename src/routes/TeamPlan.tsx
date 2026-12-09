import { usePlanView, type ReleaseViewProps } from '../hooks/usePlanView';
import { PlanView } from '../views/PlanView';
import { PlanTable } from '../views/PlanTable';
import { PlanStreamView } from '../views/PlanStreamView';
import { PlanStreamTable } from '../views/PlanStreamTable';
import { NotFound } from '../components/AppChrome';
import { useViewMode } from '../store/viewMode';
import { useAxisMode } from '../store/axisMode';

// (axis, density) → presenter. Density (cards/table) is remembered per screen; axis
// (sprint/stream) is the on-screen lens. All four share TeamChrome.
const PRESENTERS: Record<string, (props: ReleaseViewProps) => JSX.Element> = {
  'sprint:cards': PlanView,
  'sprint:table': PlanTable,
  'stream:cards': PlanStreamView,
  'stream:table': PlanStreamTable,
};

export function TeamPlan() {
  const vm = usePlanView();
  const viewMode = useViewMode('release');
  const axisMode = useAxisMode();
  const View = PRESENTERS[`${axisMode}:${viewMode}`] ?? PlanView;
  return vm ? <View {...vm} /> : <NotFound label="Team not found." />;
}
