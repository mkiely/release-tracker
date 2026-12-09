// App root. The browser URL is the single source of routing truth, which is
// what makes every screen linkable and survives a reload:
//   /                               → Home / Releases
//   /teams                          → Teams
//   /releases/:id                   → Release Overview (release plan view)
//   /releases/:id/sprints/:sprintId → Sprint view
//   /releases/:id/streams/:wsId     → Work Stream view
//   /releases/:id/backlog           → every incomplete item in the release
//   /releases/:id/unassigned        → native-build items with no work stream
// The browser URL persists routing across reloads.
//
// Since schema v34 a release id is a team id (the team owns the plan). Until the
// user picks which release each team continues from, the seed choice stands in for
// every route; a link to a retired release id redirects (AppChrome `NotFound`).

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './app-context';
import { Home } from './routes/Home';
import { Teams } from './routes/Teams';
import { Portfolio } from './routes/Portfolio';
import { Release } from './routes/Release';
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
            <Route path="/releases/:id" element={<Release />} />
            <Route path="/releases/:id/sprints/:sprintId" element={<Sprint />} />
            <Route path="/releases/:id/streams/:wsId" element={<WorkStream />} />
            <Route path="/releases/:id/backlog" element={<Backlog />} />
            <Route path="/releases/:id/unassigned" element={<Unassigned />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </AppProvider>
    </BrowserRouter>
  );
}
