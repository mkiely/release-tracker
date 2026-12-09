// App root. The browser URL is the single source of routing truth, which is
// what makes every screen linkable and survives a reload:
//   /                               → Home / Releases
//   /teams                          → Teams
//   /teams/:id                      → the team's plan
//   /teams/:id/sprints/:sprintId    → Sprint view
//   /teams/:id/streams/:wsId        → Work Stream view
//   /teams/:id/backlog              → every incomplete item on the plan
//   /teams/:id/unassigned           → items with no work stream
//   /releases/:id/...               → redirects to the same screen under /teams (lib/routes)
// The browser URL persists routing across reloads.
//
// Since schema v34 the team owns the plan. Until the user picks which release each
// team continues from, the seed choice stands in for every route.

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './app-context';
import { Home } from './routes/Home';
import { Teams } from './routes/Teams';
import { Portfolio } from './routes/Portfolio';
import { TeamPlan } from './routes/TeamPlan';
import { LegacyReleaseRedirect } from './routes/LegacyReleaseRedirect';
import { Sprint } from './routes/Sprint';
import { WorkStream } from './routes/WorkStream';
import { Backlog } from './routes/Backlog';
import { Unassigned } from './routes/Unassigned';
import { SeedChoice } from './routes/SeedChoice';
import { useStore } from './store/store';

export default function App() {
  const awaiting = useStore((s) => s.awaitingSeed);
  return (
    <BrowserRouter>
      <AppProvider>
        {awaiting ? (
          <SeedChoice awaiting={awaiting} />
        ) : (
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/teams" element={<Teams />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/teams/:id" element={<TeamPlan />} />
            <Route path="/teams/:id/sprints/:sprintId" element={<Sprint />} />
            <Route path="/teams/:id/streams/:wsId" element={<WorkStream />} />
            <Route path="/teams/:id/backlog" element={<Backlog />} />
            <Route path="/teams/:id/unassigned" element={<Unassigned />} />
            <Route path="/releases/*" element={<LegacyReleaseRedirect />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </AppProvider>
    </BrowserRouter>
  );
}
