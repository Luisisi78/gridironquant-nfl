import { useEffect, useState } from 'react';

type Metric = { n: number; brier?: number; log_loss?: number; auc?: number | null };
type Target = { regression: { n_train: number; n_test: number; mae: number; rmse: number; baseline_mean_mae: number }; calibrated_over_lines: Record<string, Metric> };
type Report = { version: string; protocol: { train_seasons: number[]; calibration_season: number; test_season: number }; positions: Record<string, { rows: number; targets: Record<string, Target> }> };

const LABELS: Record<string,string> = { passing_yards:'Yardas pase', rushing_yards:'Yardas terrestres', receiving_yards:'Yardas recibidas', receptions:'Recepciones', passing_tds:'TD pase', rushing_tds:'TD carrera', receiving_tds:'TD recepción', interceptions:'Intercepciones' };

export default function PlayerBacktestSummary() {
  const [report,setReport] = useState<Report|null>(null);
  useEffect(() => { fetch('/models/player_props_validation.json').then(r => r.ok ? r.json() : null).then(v => { if (v) setReport(v); }).catch(() => undefined); }, []);
  if (!report) return null;
  return <section className="card mt-3">
    <h3 className="text-sm font-semibold text-slate-200">Validación histórica de modelos de jugador</h3>
    <p className="mt-1 mb-3 text-xs text-slate-400">Prueba fuera de muestra: temporada {report.protocol.test_season}. Entrenamiento {report.protocol.train_seasons.join('–')} · calibración {report.protocol.calibration_season}. Estos resultados no representan las cifras experimentales de arriba.</p>
    <div className="space-y-3">
      {Object.entries(report.positions).map(([pos,data]) => <div key={pos}>
        <div className="mb-1 text-xs font-semibold text-accent">{pos}</div>
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-slate-500"><tr><th className="text-left py-1">Mercado</th><th className="text-right">MAE</th><th className="text-right">Brier OOS</th><th className="text-right">n test</th></tr></thead>
          <tbody>{Object.entries(data.targets).map(([key,value]) => {
            const probs = Object.values(value.calibrated_over_lines);
            const brier = probs.length ? probs.reduce((a,m)=>a+(m.brier ?? 0),0)/probs.length : null;
            return <tr key={key} className="border-t border-slate-800"><td className="py-1">{LABELS[key] ?? key}</td><td className="text-right font-mono">{value.regression.mae.toFixed(2)}</td><td className="text-right font-mono">{brier === null ? '—' : brier.toFixed(3)}</td><td className="text-right font-mono">{value.regression.n_test}</td></tr>;
          })}</tbody></table></div>
      </div>)}
    </div>
    <p className="mt-3 text-[11px] text-slate-500">Brier promedio simple de las líneas disponibles para cada mercado; no sustituye calibración por línea. La inferencia en vivo aún no consume estos modelos ni estas probabilidades.</p>
  </section>;
}
