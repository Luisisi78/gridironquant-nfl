import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { PerformanceRow } from '../database/predictionsRepo';

interface Props {
  rows: PerformanceRow[];
}

export default function HistoryChart({ rows }: Props) {
  if (rows.length === 0) {
    return (
      <div className="card text-center text-slate-500 text-sm py-8">
        Aún no hay predicciones resueltas. Las estadísticas aparecerán aquí
        cuando los partidos finalicen.
      </div>
    );
  }

  const sorted = [...rows].sort((a, b) => a.season.localeCompare(b.season));

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="text-sm font-semibold text-slate-200 mb-3">
          Evolución de la precisión por temporada
        </h3>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={sorted} margin={{ left: 4, right: 16, top: 8, bottom: 8 }}>
            <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
            <XAxis dataKey="season" tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <Tooltip
              contentStyle={{ background: '#131a26', border: '1px solid #1f2937', borderRadius: 8 }}
            />
            <Line
              type="monotone" dataKey="winner_accuracy" stroke="#22d3ee"
              name="Acierto ganador" dot={{ r: 3 }} strokeWidth={2}
            />
            <Line
              type="monotone" dataKey="margin_mae" stroke="#f59e0b"
              name="MAE margen" dot={{ r: 3 }} strokeWidth={2}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="text-sm font-semibold text-slate-200 mb-3">Detalle por temporada</h3>
        <table className="w-full text-xs">
          <thead className="text-slate-500 border-b border-slate-800">
            <tr>
              <th className="text-left py-1">Temporada</th>
              <th className="text-right">Acierto</th>
              <th className="text-right">MAE marg.</th>
              <th className="text-right">MAE total</th>
              <th className="text-right">Brier</th>
              <th className="text-right">ECE</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.season} className="border-b border-slate-800/50">
                <td className="py-1.5">{r.season}</td>
                <td className="text-right font-mono">{(r.winner_accuracy * 100).toFixed(1)}%</td>
                <td className="text-right font-mono">{r.margin_mae.toFixed(2)}</td>
                <td className="text-right font-mono">{r.total_mae.toFixed(2)}</td>
                <td className="text-right font-mono">{r.brier_score.toFixed(4)}</td>
                <td className="text-right font-mono">{r.ece.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}