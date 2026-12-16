import { useState } from 'react';
import { MatchInfo, PlayerInfo } from '../types';
import { ManualAdjustments, PredictionReport } from '../types/prediction';

interface Props {
  match: MatchInfo;
  homePlayers: PlayerInfo[];
  awayPlayers: PlayerInfo[];
  baselineReport: PredictionReport;
  onRerun: (adj: ManualAdjustments) => Promise<PredictionReport>;
}

/**
 * Permite cambiar QB, lesiones, clima y comparar antes/después.
 */
export default function WhatIfPanel({
  match, homePlayers, awayPlayers, baselineReport, onRerun,
}: Props) {
  const [adj, setAdj] = useState<ManualAdjustments>({});
  const [after, setAfter] = useState<PredictionReport | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const rep = await onRerun(adj);
      setAfter(rep);
    } finally {
      setBusy(false);
    }
  };

  const homeQbs = homePlayers.filter((p) => p.position === 'QB');
  const awayQbs = awayPlayers.filter((p) => p.position === 'QB');

  const setQb = (side: 'home' | 'away', id: string) => {
    setAdj((a) => ({ ...a, qbOverride: { ...(a.qbOverride ?? {}), [`${side}QbId`]: id } }));
  };

  const setQbAvailable = (side: 'home' | 'away', available: boolean) => {
    setAdj((a) => ({
      ...a,
      qbAvailable: { ...(a.qbAvailable ?? {}), [side]: available },
    }));
  };

  return (
    <div className="card space-y-4">
      <h3 className="text-sm font-semibold text-slate-200">Simulación What-If</h3>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-slate-500 mb-1">
            QB titular {match.home.abbreviation}
          </label>
          <select
            className="w-full bg-bg-hover rounded px-2 py-1 text-sm border border-slate-700"
            onChange={(e) => setQb('home', e.target.value)}
            value={adj.qbOverride?.homeQbId ?? ''}
          >
            <option value="">Automático</option>
            {homeQbs.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <label className="flex items-center gap-2 mt-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={adj.qbAvailable?.home ?? true}
              onChange={(e) => setQbAvailable('home', e.target.checked)}
              className="accent-accent"
            />
            Disponible
          </label>
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">
            QB titular {match.away.abbreviation}
          </label>
          <select
            className="w-full bg-bg-hover rounded px-2 py-1 text-sm border border-slate-700"
            onChange={(e) => setQb('away', e.target.value)}
            value={adj.qbOverride?.awayQbId ?? ''}
          >
            <option value="">Automático</option>
            {awayQbs.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <label className="flex items-center gap-2 mt-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={adj.qbAvailable?.away ?? true}
              onChange={(e) => setQbAvailable('away', e.target.checked)}
              className="accent-accent"
            />
            Disponible
          </label>
        </div>
      </div>

      <button
        className="btn-primary w-full"
        disabled={busy}
        onClick={run}
      >
        {busy ? 'Ejecutando…' : 'Recalcular'}
      </button>

      {after && (
        <Comparison baseline={baselineReport} after={after} homeAbbr={match.home.abbreviation} awayAbbr={match.away.abbreviation} />
      )}
    </div>
  );
}

function Comparison({
  baseline, after, homeAbbr, awayAbbr,
}: { baseline: PredictionReport; after: PredictionReport; homeAbbr: string; awayAbbr: string }) {
  const rows: { label: string; base: string; next: string; delta: number }[] = [
    {
      label: `P(${homeAbbr})`,
      base: `${(baseline.simulation.homeWinProb * 100).toFixed(1)}%`,
      next: `${(after.simulation.homeWinProb * 100).toFixed(1)}%`,
      delta: after.simulation.homeWinProb - baseline.simulation.homeWinProb,
    },
    {
      label: `P(${awayAbbr})`,
      base: `${(baseline.simulation.awayWinProb * 100).toFixed(1)}%`,
      next: `${(after.simulation.awayWinProb * 100).toFixed(1)}%`,
      delta: after.simulation.awayWinProb - baseline.simulation.awayWinProb,
    },
    {
      label: 'Margen esperado',
      base: baseline.simulation.marginMean.toFixed(2),
      next: after.simulation.marginMean.toFixed(2),
      delta: after.simulation.marginMean - baseline.simulation.marginMean,
    },
    {
      label: 'Total esperado',
      base: baseline.simulation.fairTotal.toFixed(1),
      next: after.simulation.fairTotal.toFixed(1),
      delta: after.simulation.fairTotal - baseline.simulation.fairTotal,
    },
  ];

  return (
    <div className="border-t border-slate-800 pt-3 space-y-1 text-xs">
      <div className="grid grid-cols-4 gap-2 text-slate-500 font-medium">
        <div>Métrica</div><div className="text-right">Antes</div>
        <div className="text-right">Después</div><div className="text-right">Δ</div>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-4 gap-2 font-mono">
          <div className="text-slate-300">{r.label}</div>
          <div className="text-right text-slate-400">{r.base}</div>
          <div className="text-right text-slate-100">{r.next}</div>
          <div className={`text-right ${r.delta > 0 ? 'text-good' : r.delta < 0 ? 'text-bad' : 'text-slate-500'}`}>
            {r.delta >= 0 ? '+' : ''}{r.delta.toFixed(3)}
          </div>
        </div>
      ))}
    </div>
  );
}