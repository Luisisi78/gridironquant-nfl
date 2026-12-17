import { useEffect, useState } from 'react';
import { MatchInfo } from '../types';
import { fetchScoreboard } from '../services/espnService';
import MatchCard from '../components/MatchCard';
import { predictMatch } from '../engine/predictionEngine';
import { loadManifest } from '../engine/onnxRunner';
import {
  buildReport, deliverReport, fetchMarketLine, reportFilename, type GameReport,
} from '../services/reportExport';

interface Props {
  onSelect: (m: MatchInfo) => void;
}

export default function HomeScreen({ onSelect }: Props) {
  const [matches, setMatches] = useState<MatchInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pre' | 'post'>('all');
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const load = async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchScoreboard(undefined, force);
      setMatches(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filtered = matches.filter((m) =>
    filter === 'all' ? true : m.status === filter
  );

  const today = filtered.filter((m) =>
    new Date(m.date).toDateString() === new Date().toDateString()
  );
  const upcoming = filtered.filter((m) =>
    m.status === 'pre' && !today.includes(m)
  );
  const recent = filtered.filter((m) => m.status === 'post');
  const upcomingAll = matches.filter((m) => m.status === 'pre');

  const exportAll = async () => {
    setExportMsg(null);
    try {
      const manifest = await loadManifest().catch(() => null);
      const calibration = manifest?.reliability?.calibration
        ? { method: 'platt' as const, platt: manifest.reliability.calibration.platt }
        : { method: 'none' as const };
      const games: GameReport[] = [];
      let failed = 0;
      // Secuencial: predictMatch comparte sesiones ONNX y caché; en paralelo
      // se pisan. Puede tardar con la semana completa.
      for (let i = 0; i < upcomingAll.length; i++) {
        setExporting(`Generando reporte… ${i + 1}/${upcomingAll.length}`);
        try {
          const report = await predictMatch(upcomingAll[i], { calibration });
          const market = await fetchMarketLine(upcomingAll[i].eventId);
          games.push({ report, market });
        } catch {
          failed++;
        }
      }
      if (games.length === 0) throw new Error('ningún partido se pudo predecir');
      const how = await deliverReport(reportFilename('semana'), buildReport(games));
      setExportMsg(
        (how === 'clipboard' ? 'Reporte copiado al portapapeles.' : 'Reporte IA listo (.txt).')
        + (failed ? ` ${failed} partido(s) fallaron y quedaron fuera.` : ''));
    } catch (e) {
      setExportMsg(`No se pudo generar el reporte: ${String(e)}`);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="p-4 space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Partidos NFL</h2>
        <button
          className="text-xs text-accent hover:underline"
          onClick={() => void load(true)}
        >
          Actualizar
        </button>
      </div>

      <div className="flex gap-1 bg-bg-card rounded-lg p-1 text-xs">
        {([
          ['all', 'Todos'],
          ['pre', 'Próximos'],
          ['post', 'Resultados'],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setFilter(k)}
            className={`flex-1 py-1.5 rounded ${
              filter === k ? 'bg-accent text-slate-900' : 'text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {upcomingAll.length > 0 && (
        <button className="btn-ghost w-full" disabled={exporting !== null} onClick={() => void exportAll()}>
          {exporting ?? '⬇ Reporte IA de todos los partidos (.txt)'}
        </button>
      )}
      {exportMsg && <p className="text-xs text-slate-500 text-center">{exportMsg}</p>}

      {loading && <div className="text-center text-slate-500 py-10">Cargando…</div>}
      {error && (
        <div className="card text-bad text-sm">
          Error al cargar: {error}
          <button
            className="ml-2 text-accent underline"
            onClick={() => void load(true)}
          >
            Reintentar
          </button>
        </div>
      )}

      {!loading && !error && filtered.length === 0 && (
        <div className="text-center text-slate-500 py-10">
          No hay partidos para este filtro.
        </div>
      )}

      {today.length > 0 && (
        <Section title="Hoy">
          {today.map((m) => <MatchCard key={m.eventId} match={m} onSelect={onSelect} />)}
        </Section>
      )}

      {upcoming.length > 0 && (
        <Section title="Próximos">
          {upcoming.slice(0, 16).map((m) => <MatchCard key={m.eventId} match={m} onSelect={onSelect} />)}
        </Section>
      )}

      {recent.length > 0 && (
        <Section title="Finalizados recientes">
          {recent.slice(0, 16).map((m) => <MatchCard key={m.eventId} match={m} onSelect={onSelect} />)}
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="text-xs uppercase tracking-wider text-slate-500 font-medium">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}