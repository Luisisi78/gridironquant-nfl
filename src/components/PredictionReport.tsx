import { PredictionReport as Report } from '../types/prediction';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';

interface Props {
  report: Report;
}

export default function PredictionReport({ report }: Props) {
  const { simulation, ensemble, match } = report;
  const homeAbbr = match.home.abbreviation;
  const awayAbbr = match.away.abbreviation;

  const fav = simulation.homeWinProb >= simulation.awayWinProb ? homeAbbr : awayAbbr;
  const favProb = Math.max(simulation.homeWinProb, simulation.awayWinProb);

  return (
    <div className="space-y-4">
      {/* Cabecera */}
      <div className="card">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">Ganador proyectado</div>
            <div className="text-3xl font-bold text-accent">{fav}</div>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500">Probabilidad</div>
            <div className="text-3xl font-mono text-slate-100">
              {(favProb * 100).toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-slate-800 grid grid-cols-2 gap-4 text-center">
          <div>
            <div className="text-xs text-slate-500">Marcador proyectado</div>
            <div className="text-2xl font-mono text-slate-100">
              {Math.round(simulation.awayScoreMedian)} - {Math.round(simulation.homeScoreMedian)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {awayAbbr} @ {homeAbbr}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Fair Spread</div>
            <div className="text-2xl font-mono text-slate-100">
              {simulation.fairSpread >= 0 ? '+' : ''}{simulation.fairSpread.toFixed(1)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Fair Total {simulation.fairTotal.toFixed(1)}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-800 grid grid-cols-3 gap-2 text-center text-xs">
          <div>
            <div className="text-slate-500">P({homeAbbr})</div>
            <div className="font-mono text-slate-100">{(simulation.homeWinProb * 100).toFixed(1)}%</div>
          </div>
          <div>
            <div className="text-slate-500">Empate</div>
            <div className="font-mono text-slate-100">{(simulation.tieProb * 100).toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-slate-500">P({awayAbbr})</div>
            <div className="font-mono text-slate-100">{(simulation.awayWinProb * 100).toFixed(1)}%</div>
          </div>
        </div>
        <div className="mt-3 probability-track" role="img" aria-label={`Probabilidad ${homeAbbr} ${(simulation.homeWinProb * 100).toFixed(1)}%, empate ${(simulation.tieProb * 100).toFixed(1)}%, ${awayAbbr} ${(simulation.awayWinProb * 100).toFixed(1)}%`}>
          <span className="prob-home" style={{ width: `${simulation.homeWinProb * 100}%` }} />
          <span className="prob-tie" style={{ width: `${simulation.tieProb * 100}%` }} />
          <span className="prob-away" style={{ width: `${simulation.awayWinProb * 100}%` }} />
        </div>
      </div>

      {/* Distribución del marcador */}
      <div className="card">
        <h3 className="text-sm font-semibold text-slate-200 mb-3">
          Distribución del marcador (Monte Carlo, n={simulation.nSims.toLocaleString('es-ES')})
        </h3>
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={buildDistData(simulation.homeScoreDist, simulation.awayScoreDist)}>
            <XAxis dataKey="bin" tick={{ fill: '#94a3b8', fontSize: 10 }} />
            <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />
            <Tooltip
              contentStyle={{ background: '#131a26', border: '1px solid #1f2937', borderRadius: 8 }}
            />
            <Bar dataKey="home" fill="#22d3ee" name={homeAbbr} />
            <Bar dataKey="away" fill="#f97316" name={awayAbbr} />
          </BarChart>
        </ResponsiveContainer>
        <div className="mt-2 text-xs text-slate-500">
          Percentiles del margen: p10 = {simulation.marginPercentiles.p10},
          {' '}p50 = {simulation.marginPercentiles.p50},
          {' '}p90 = {simulation.marginPercentiles.p90}
        </div>
      </div>

      {/* Otros modelos */}
      <div className="card">
        <h3 className="text-sm font-semibold text-slate-200 mb-3">Predicciones por modelo</h3>
        <div className="space-y-1 text-xs">
          {report.teamModels.map((m, i) => (
            <div key={i} className="flex justify-between font-mono">
              <span className="text-slate-400">{m.model}</span>
              <span className="text-slate-200">
                {m.homePoints.toFixed(1)} - {m.awayPoints.toFixed(1)}
                <span className="ml-2 text-slate-500">
                  ({(m.homeWinProb * 100).toFixed(1)}%)
                </span>
              </span>
            </div>
          ))}
          <div className="flex justify-between font-mono pt-2 border-t border-slate-800">
            <span className="text-accent">ensemble+adj</span>
            <span className="text-slate-100">
              {ensemble.homePoints.toFixed(1)} - {ensemble.awayPoints.toFixed(1)}
              <span className="ml-2 text-slate-400">
                ({(ensemble.homeWinProb * 100).toFixed(1)}%)
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* Matchup de yardas (informativo; no mueve la predicción) */}
      {report.yardMatchup && (
        <div className="card">
          <h3 className="text-sm font-semibold text-slate-200 mb-3">
            Matchup de yardas (ofensiva vs defensiva rival)
          </h3>
          <div className="space-y-1 text-xs font-mono">
            <div className="flex justify-between text-slate-500">
              <span></span><span>pase · tierra · total esperado</span>
            </div>
            {([['away', awayAbbr], ['home', homeAbbr]] as const).map(([k, abbr]) => {
              const m = report.yardMatchup![k];
              return (
                <div key={k} className="flex justify-between">
                  <span className="text-slate-400">{abbr}</span>
                  <span className="text-slate-200">
                    {m.offPassYpg.toFixed(0)} vs {m.defPassAllowedYpg.toFixed(0)} → {m.expectedPassYds.toFixed(0)}
                    {' · '}
                    {m.offRushYpg.toFixed(0)} vs {m.defRushAllowedYpg.toFixed(0)} → {m.expectedRushYds.toFixed(0)}
                    {' · '}
                    <span className="text-accent">{m.expectedTotalYds.toFixed(0)}</span>
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Yardas por partido de temporada (ESPN). Informativo: no entra al
            motor porque el backtest no mostró mejora.
          </div>
        </div>
      )}

      {report.notes && report.notes.length > 0 && (
        <div className="text-xs text-amber-400/90 space-y-1">
          {report.notes.map((n, i) => <div key={i}>⚠ {n}</div>)}
        </div>
      )}

      <div className="text-xs text-slate-500 text-center">
        Estimación estadística; no garantiza el resultado. Modelo {report.modelVersion} · semilla {report.seed} ·{' '}
        {new Date(report.generatedAt).toLocaleString('es-ES')}
      </div>
    </div>
  );
}

function buildDistData(homeDist: number[], awayDist: number[]) {
  const n = Math.max(homeDist.length, awayDist.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      bin: `${i * 3}`,
      home: homeDist[i] ?? 0,
      away: awayDist[i] ?? 0,
    });
  }
  return out;
}

