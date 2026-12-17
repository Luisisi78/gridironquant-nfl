import PlayerBacktestSummary from './PlayerBacktestSummary';
import { PlayerProjection } from '../types/models';

interface Props {
  projections: PlayerProjection[];
  teamAbbrById: Record<string, string>;
}

export default function PlayerProjectionsTable({ projections, teamAbbrById }: Props) {
  if (projections.length === 0) {
    return (
      <div className="card text-center text-slate-500 text-sm py-8">
        Sin proyecciones individuales disponibles.
      </div>
    );
  }

  return (
    <>
    <div className="card overflow-x-auto">
      <h3 className="text-sm font-semibold text-slate-200 mb-2">Proyecciones individuales</h3>
      <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">
        <strong>Estimación experimental · No usar como probabilidad de apuesta.</strong>
        <div className="mt-1 text-amber-100/70">Las cifras mostradas aquí aún proceden del simulador actual. El backtest histórico estático se informa por separado; sus modelos no están conectados todavía a la predicción en vivo.</div>
      </div>
      <table className="w-full text-xs">
        <thead className="text-slate-500 border-b border-slate-800">
          <tr>
            <th className="text-left py-1.5 pr-2">Jugador</th>
            <th className="text-left">Pos</th>
            <th className="text-right">Yds</th>
            <th className="text-right">TD</th>
            <th className="text-right">P(TD)</th>
            <th className="text-right">P50</th>
            <th className="text-right">P90</th>
          </tr>
        </thead>
        <tbody>
          {projections
            .sort((a, b) => (b.touchdowns + tdFromDist(b)) - (a.touchdowns + tdFromDist(a)))
            .map((p) => {
              const dist = primaryDist(p);
              const yds = dist ? dist.p50 : 0;
              const p90 = dist ? dist.p90 : 0;
              return (
                <tr key={p.playerId} className="border-b border-slate-800/50">
                  <td className="py-1.5 pr-2">
                    <span className="text-slate-100">{p.name}</span>
                    <span className="text-slate-500 ml-1">
                      {teamAbbrById[p.teamId] ?? ''}
                    </span>
                  </td>
                  <td className="text-accent font-mono">{p.position}</td>
                  <td className="text-right font-mono">{yds.toFixed(1)}</td>
                  <td className="text-right font-mono">{p.touchdowns.toFixed(2)}</td>
                  <td className="text-right font-mono">{Math.round(p.tdProb * 100)}%</td>
                  <td className="text-right font-mono text-slate-400">{yds.toFixed(0)}</td>
                  <td className="text-right font-mono text-slate-400">{p90.toFixed(0)}</td>
                </tr>
              );
            })}
        </tbody>
      </table>

      {projections.some((p) => p.thresholds) && (
        <div className="mt-4 space-y-1 text-xs">
          <h4 className="text-slate-500 mb-1">Frecuencia estimada por umbral · experimental</h4>
          {projections
            .filter((p) => p.thresholds)
            .slice(0, 6)
            .map((p) => (
              <div key={p.playerId} className="flex flex-wrap gap-1.5">
                <span className="text-slate-400">{p.name}:</span>
                {Object.entries(p.thresholds!).map(([k, v]) => (
                  <span key={k} className="bg-bg-hover px-1.5 py-0.5 rounded font-mono">
                    {k} {Math.round(v * 100)}%
                  </span>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
    <PlayerBacktestSummary />
    </>
  );
}

function primaryDist(p: PlayerProjection) {
  return p.passYards ?? p.rushYards ?? p.recYards ?? null;
}

function tdFromDist(p: PlayerProjection): number {
  const d = primaryDist(p);
  return d ? d.p50 / 500 : 0;
}