// src/App.tsx
import { useState } from 'react';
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

  return (
    <div className="h-full flex flex-col bg-bg">
      <header className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <h1 className="text-lg font-bold tracking-tight">
          Gridiron<span className="text-accent">Quant</span> NFL
        </h1>
        <nav className="flex gap-2 text-sm">
          <button
            className={route.name === 'home' ? 'text-accent' : 'text-slate-400'}
            onClick={() => setRoute({ name: 'home' })}
          >Partidos</button>
          <button
            className={route.name === 'history' ? 'text-accent' : 'text-slate-400'}
            onClick={() => setRoute({ name: 'history' })}
          >Historial</button>
        </nav>
      </header>
      <main className="flex-1 overflow-y-auto scrollbar-thin">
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