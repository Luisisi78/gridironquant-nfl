import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, ReferenceLine } from 'recharts';
import { FactorContribution } from '../types/prediction';

interface Props {
  factors: FactorContribution[];
  baseline: number;
  target: 'margin' | 'total';
}

/**
 * Waterfall: muestra el impacto acumulado de cada factor sobre el valor base.
 * Recharts no trae waterfall nativo, así que construimos la serie a mano.
 */
export default function FactorsWaterfall({ factors, baseline, target }: Props) {
  const subset = factors.filter((f) => f.target === target);

  let running = baseline;
  const data = subset.map((f) => {
    const start = running;
    const end = running + f.delta;
    running = end;
    return {
      name: f.factor,
      base: Math.min(start, end),
      delta: Math.abs(f.delta),
      signed: f.delta,
      running: end,
    };
  });

  // Añadimos un "final" al cierre
  data.push({
    name: 'Total',
    base: 0,
    delta: Math.abs(running),
    signed: running,
    running,
  });

  const min = Math.min(0, ...data.map((d) => d.base));
  const max = Math.max(...data.map((d) => d.base + d.delta));

  return (
    <div className="card">
      <h3 className="text-sm font-semibold text-slate-200 mb-3">
        Contribución de factores · {target === 'margin' ? 'Margen' : 'Total'}
      </h3>
      <ResponsiveContainer width="100%" height={Math.max(220, data.length * 32)}>
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24, top: 8, bottom: 8 }}>
          <XAxis
            type="number"
            domain={[min, max]}
            tickFormatter={(v) => v.toFixed(1)}
            tick={{ fill: '#94a3b8', fontSize: 10 }}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={140}
            tick={{ fill: '#cbd5e1', fontSize: 11 }}
          />
          <Tooltip
            contentStyle={{ background: '#131a26', border: '1px solid #1f2937', borderRadius: 8 }}
            formatter={(_v, _n, item: any) => [
              `${item.payload.signed >= 0 ? '+' : ''}${item.payload.signed.toFixed(2)}`,
              'Δ',
            ]}
          />
          <ReferenceLine x={baseline} stroke="#22d3ee" strokeDasharray="3 3" />
          <Bar dataKey="base" stackId="a" fill="transparent" />
          <Bar dataKey="delta" stackId="a">
            {data.map((d, i) => (
              <Cell key={i} fill={d.signed >= 0 ? '#22c55e' : '#ef4444'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <p className="text-xs text-slate-500 mt-2">
        Base del ensemble: <span className="font-mono text-slate-300">{baseline.toFixed(2)}</span>
        {' · '}Resultado final: <span className="font-mono text-accent">{running.toFixed(2)}</span>
      </p>
    </div>
  );
}