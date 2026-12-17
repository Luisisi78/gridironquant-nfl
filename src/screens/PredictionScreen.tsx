import { useEffect, useState } from 'react';
import { MatchInfo } from '../types';
import { ManualAdjustments, PredictionReport as Report } from '../types/prediction';
import { AnalysisContext } from './MatchAnalysisScreen';
import { predictMatch } from '../engine/predictionEngine';
import { loadManifest } from '../engine/onnxRunner';
import { savePrediction, lockPrediction } from '../database/predictionsRepo';
import PredictionReport from '../components/PredictionReport';
import FactorsWaterfall from '../components/FactorsWaterfall';
import PlayerProjectionsTable from '../components/PlayerProjectionsTable';
import WhatIfPanel from '../components/WhatIfPanel';
import ReliabilityGauge from '../components/ReliabilityGauge';
import { buildReport, deliverReport, fetchMarketLine, reportFilename } from '../services/reportExport';

interface Props {
  match: MatchInfo;
  onBack: () => void;
}

export default function PredictionScreen({ match, onBack }: Props) {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [calibrated, setCalibrated] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const manifest = await loadManifest().catch(() => null);
        const calibration = manifest?.reliability?.calibration
          ? { method: 'platt' as const, platt: manifest.reliability.calibration.platt }
          : { method: 'none' as const };
        setCalibrated(calibration.method !== 'none');

        const rep = await predictMatch(match, { calibration });
        setReport(rep);

        const id = await savePrediction(rep);
        setSavedId(id);
        // Bloqueamos inmediatamente si el partido ya empezó
        if (match.status !== 'pre' && id) {
          await lockPrediction(id);
        }
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [match.eventId]);

  const rerun = async (adj: ManualAdjustments): Promise<Report> => {
    const manifest = await loadManifest().catch(() => null);
    const calibration = manifest?.reliability?.calibration
      ? { method: 'platt' as const, platt: manifest.reliability.calibration.platt }
      : { method: 'none' as const };
    const rep = await predictMatch(match, { manualAdjustments: adj, calibration });
    return rep;
  };

  if (loading) {
    return (
      <div className="p-6 text-center text-slate-500 space-y-2">
        <div className="text-sm">Ejecutando modelos y Monte Carlo…</div>
        <div className="text-xs">(puede tardar unos segundos)</div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-6 space-y-3">
        <div className="text-bad">Error: {error}</div>
        <button className="btn-ghost" onClick={onBack}>← Volver</button>
      </div>
    );
  }
  if (!report) return null;

  const teamAbbrById: Record<string, string> = {
    [match.home.id]: match.home.abbreviation,
    [match.away.id]: match.away.abbreviation,
  };

  return (
    <div className="p-4 space-y-4 pb-8">
      <div className="flex items-center justify-between">
        <button className="text-sm text-slate-400" onClick={onBack}>← Análisis</button>
        <h2 className="text-sm font-semibold">
          {match.away.abbreviation} @ {match.home.abbreviation}
        </h2>
        <div className="w-8" />
      </div>

      <button
        className="btn-ghost w-full"
        disabled={exporting}
        onClick={async () => {
          setExporting(true);
          setExportMsg(null);
          try {
            const market = await fetchMarketLine(match.eventId);
            const text = buildReport([{ report, market }]);
            const how = await deliverReport(
              reportFilename(`${match.away.abbreviation}-en-${match.home.abbreviation}`), text);
            setExportMsg(how === 'clipboard' ? 'Reporte copiado al portapapeles.' : 'Reporte IA listo (.txt).');
          } catch (e) {
            setExportMsg(`No se pudo generar el reporte: ${String(e)}`);
          } finally {
            setExporting(false);
          }
        }}
      >
        {exporting ? 'Generando reporte…' : '⬇ Reporte IA (.txt)'}
      </button>
      {exportMsg && <p className="text-xs text-slate-500 text-center">{exportMsg}</p>}

      <PredictionReport report={report} />

      <FactorsWaterfall
        factors={report.factors}
        baseline={report.ensemble.margin - report.factors.filter((f) => f.target === 'margin').reduce((s, f) => s + f.delta, 0)}
        target="margin"
      />

      <FactorsWaterfall
        factors={report.factors}
        baseline={report.ensemble.total - report.factors.filter((f) => f.target === 'total').reduce((s, f) => s + f.delta, 0)}
        target="total"
      />

      <PlayerProjectionsTable
        projections={report.playerProjections}
        teamAbbrById={teamAbbrById}
      />

      <ReliabilityGauge reliability={report.reliability} calibrated={calibrated} />

      <WhatIfPanel
        match={match}
        homePlayers={[]}
        awayPlayers={[]}
        baselineReport={report}
        onRerun={rerun}
      />

      {savedId && (
        <p className="text-xs text-slate-500 text-center">
          Predicción guardada (ID {savedId}).
        </p>
      )}
    </div>
  );
}

void (null as unknown as AnalysisContext);