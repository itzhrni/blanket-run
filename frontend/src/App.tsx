import { useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { API_MODE } from './api/client';
import { useVolunteer } from './hooks/useVolunteer';
import { Layout } from './components/Layout';
import { JoinModal } from './components/JoinModal';
import { BoardPage } from './pages/BoardPage';
import { StockPage } from './pages/StockPage';
import { NeedsPage } from './pages/NeedsPage';
import { RacePage } from './pages/RacePage';
import { RunPage } from './pages/RunPage';

export default function App() {
  const { volunteer, saveVolunteer } = useVolunteer();
  const [joinOpen, setJoinOpen] = useState(false);
  // Keep activeRunId in memory only (localStorage is strictly volunteerId/name only)
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const showJoinModal = joinOpen || !volunteer;

  return (
    <HashRouter>
      <Layout
        volunteer={volunteer}
        apiMode={API_MODE}
        onOpenJoin={() => setJoinOpen(true)}
      >
        <Routes>
          <Route
            path="/"
            element={
              <BoardPage
                volunteer={volunteer}
                onRequireJoin={() => setJoinOpen(true)}
              />
            }
          />
          <Route
            path="/stock"
            element={
              <StockPage
                volunteer={volunteer}
                onRequireJoin={() => setJoinOpen(true)}
              />
            }
          />
          <Route path="/needs" element={<NeedsPage activeRunId={activeRunId} />} />
          <Route path="/race" element={<RacePage />} />
          <Route
            path="/run"
            element={
              <RunPage
                volunteer={volunteer}
                activeRunId={activeRunId}
                onActiveRunChange={setActiveRunId}
                onRequireJoin={() => setJoinOpen(true)}
              />
            }
          />
        </Routes>
      </Layout>

      <JoinModal
        open={showJoinModal}
        canClose={Boolean(volunteer)}
        onClose={() => setJoinOpen(false)}
        onJoined={(v) => {
          saveVolunteer(v);
          setJoinOpen(false);
        }}
      />
    </HashRouter>
  );
}
