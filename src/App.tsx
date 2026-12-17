import { useState } from 'react';
import { LOGO_DATA_URI } from './assets/logo';
import HomeScreen from './screens/HomeScreen';
import MatchAnalysisScreen from './screens/MatchAnalysisScreen';
import PredictionScreen from './screens/PredictionScreen';
import HistoryScreen from './screens/HistoryScreen';
import { MatchInfo } from './types';

type Route =
  | { name: 'home' }
  | { name: 'analysis'; match: MatchInfo }
  | { name: 'prediction'; match: MatchInfo }
  | { name: 'history' };

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const activeTab = route.name === 'history' ? 'history' : 'games';

  return (
    <div className="app-shell h-full flex flex-col bg-bg">
      <header className="app-header px-4 py-3 flex items-center justify-between gap-3">
        <div className="brand-lockup min-w-0 flex items-center gap-3">
          <div className="brand-mark">
            <img src={LOGO_DATA_URI} alt="GridironQuant NFL" />
          </div>
          <div className="min-w-0">
            <div className="brand-name">Gridiron<span>Quant</span></div>
            <div className="brand-subtitle">NFL ANALYTICS</div>
          </div>
        </div>
        <nav className="top-nav flex shrink-0 items-center gap-1" aria-label="Navegación principal">
          <button
            className={activeTab === 'games' ? 'top-nav-item active' : 'top-nav-item'}
            onClick={() => setRoute({ name: 'home' })}
          >Partidos</button>
          <button
            className={activeTab === 'history' ? 'top-nav-item active' : 'top-nav-item'}
            onClick={() => setRoute({ name: 'history' })}
          >Historial</button>
        </nav>
      </header>
      <main className="app-content flex-1 overflow-y-auto scrollbar-thin">
        {route.name === 'home' && (
          <HomeScreen onSelect={(m) => setRoute({ name: 'analysis', match: m })} />
        )}
        {route.name === 'analysis' && (
          <MatchAnalysisScreen
            match={route.match}
            onBack={() => setRoute({ name: 'home' })}
            onProceed={() => setRoute({ name: 'prediction', match: route.match })}
          />
        )}
        {route.name === 'prediction' && (
          <PredictionScreen
            match={route.match}
            onBack={() => setRoute({ name: 'analysis', match: route.match })}
          />
        )}
        {route.name === 'history' && <HistoryScreen />}
      </main>
    </div>
  );
}
