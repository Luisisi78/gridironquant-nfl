import { useEffect, useState } from 'react';
import {
  listPredictions, StoredPredictionRow, getSeasonPerformance, PerformanceRow,
} from '../database/predictionsRepo';
import HistoryChart from '../components/HistoryChart';

export default function HistoryScreen() {
  const [preds, setPreds] = useState<StoredPredictionRow[]>([]);
  const [perf, setPerf] = useState<PerformanceRow[]>([]);

  useEffect(() => {
    (async () => {
      const p = await listPredictions(100);
      setPreds(p);
      const s = await getSeasonPerformance();
      setPerf(s);
    })();
  }, []);

  return (
    <div className="p-4 space-y-4">
      <h2 className="text-base font-semibold">Historial de predicciones</h2>

      <HistoryChart rows={perf} />

      <div className="space-y-2">
        {preds.length === 0 && (
          <div className="card text-center text-slate-500 text-sm py-8">
            Aún no has ejecutado ninguna predicción.
          </div>
        )}
        {preds.map((p) => (
          <div key={p.id} className="card">
            <div className="flex justify-between text-xs text-slate-500">
              <span>{new Date(p.match_date).toLocaleDateString('es-ES')}</span>
              <span>
                {p.locked ? '🔒 Bloqueada' : p.resolved ? '✓ Resuelta' : 'Abierta'}
              </span>
            </div>
            <div className="flex justify-between items-center mt-1">
              <span className="text-sm">
                {p.away_team} @ {p.home_team}
              </span>
              <span className="text-xs font-mono text-accent">
                {(p.home_win_prob * 100).toFixed(0)}% / {(p.away_win_prob * 100).toFixed(0)}%
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Marcador proy.: {p.away_points_mean.toFixed(1)} - {p.home_points_mean.toFixed(1)}
              {p.fair_total !== null && <> · Total {p.fair_total.toFixed(1)}</>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}