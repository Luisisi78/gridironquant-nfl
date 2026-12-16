import { ModelReliability } from '../types/models';

interface Props {
  reliability: ModelReliability;
  calibrated: boolean;
}

export default function ReliabilityGauge({ reliability, calibrated }: Props) {
  const hasData = Number.isFinite(reliability.brierScore) && reliability.sampleSize > 0;
  const brierLabel = !hasData ? 'Sin datos' : reliability.brierScore.toFixed(4);
  const eceLabel = !hasData ? '—' : reliability.ece.toFixed(4);
  const llLabel = !hasData ? '—' : reliability.logLoss.toFixed(4);

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-200">Fiabilidad predictiva</h3>
        <span
          className={`text-xs px-2 py-0.5 rounded ${
            calibrated ? 'bg-good/20 text-good' : 'bg-warn/20 text-warn'
          }`}
        >
          {calibrated ? 'Calibrado' : 'Sin calibrar'}
        </span>
      </div>

      {!hasData ? (
        <p className="text-xs text-slate-500">
          No hay métricas de backtesting disponibles. Ejecuta el pipeline de entrenamiento
          (<span className="font-mono">training/</span>) para generar el manifest con
          fiabilidad real. No se inventan valores.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Metric label="Brier" value={brierLabel} />
            <Metric label="Log Loss" value={llLabel} />
            <Metric label="ECE" value={eceLabel} />
          </div>
          <div className="grid grid-cols-2 gap-2 text-center pt-2 border-t border-slate-800">
            <Metric label="MAE margen" value={reliability.maeMargin.toFixed(2)} />
            <Metric label="MAE total" value={reliability.maeTotal.toFixed(2)} />
          </div>
          <p className="text-xs text-slate-500">
            Muestra: {reliability.sampleSize.toLocaleString('es-ES')} partidos ·{' '}
            Temporada {reliability.season} · calibrado {reliability.calibratedOn}
          </p>
        </>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-base font-mono text-slate-100">{value}</div>
    </div>
  );
}