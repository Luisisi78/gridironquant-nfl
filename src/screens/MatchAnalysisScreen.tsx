import { useEffect, useState } from 'react';
import { MatchInfo, TeamStats, PlayerInfo, WeatherData } from '../types';
import { ManualAdjustments } from '../types/prediction';
import { fetchTeamStats, fetchTeamRoster, fetchInjuries } from '../services/espnService';
import { fetchWeatherForStadium } from '../services/weatherService';
import { getStadium } from '../services/stadiums';
import { makeMeta } from '../services/dataQuality';
import ManualAdjustmentsPanel from '../components/ManualAdjustmentsPanel';
import DataQualityBadge from '../components/DataQualityBadge';

interface Props {
  match: MatchInfo;
  onBack: () => void;
  onProceed: (adj: ManualAdjustments, ctx: AnalysisContext) => void;
}

export interface AnalysisContext {
  homeStats: TeamStats;
  awayStats: TeamStats;
  homePlayers: PlayerInfo[];
  awayPlayers: PlayerInfo[];
  weather: WeatherData;
}

const EMPTY_STATS = (teamId: string): TeamStats => ({
  teamId, gamesPlayed: 0, pointsFor: 0, pointsAgainst: 0,
  passYards: 0, rushYards: 0, yardsPerPlay: 0,
  epaPerPlay: 0, passEpa: 0, rushEpa: 0,
  successRate: 0.45, explosiveRate: 0.12,
  thirdDownConv: 0.40, redZoneTdRate: 0.55,
  turnovers: 0, sackRate: 0.065, pressureRate: 0.25,
  pacePlaysPerGame: 64, restDays: 7,
  meta: makeMeta('fallback', 'unknown'),
});

export default function MatchAnalysisScreen({ match, onBack, onProceed }: Props) {
  const [loading, setLoading] = useState(true);
  const [ctx, setCtx] = useState<AnalysisContext | null>(null);
  const [adj, setAdj] = useState<ManualAdjustments>({});
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const stadium = getStadium(match.home.abbreviation);
      const results = await Promise.allSettled([
        fetchTeamStats(match.home.id),
        fetchTeamStats(match.away.id),
        fetchTeamRoster(match.home.id),
        fetchTeamRoster(match.away.id),
        fetchInjuries(),
        stadium ? fetchWeatherForStadium(stadium, match.date) : Promise.resolve(null),
      ]);
      const [hStats, aStats, hRoster, aRoster, inj, w] = results;

      const homeStats: TeamStats = hStats.status === 'fulfilled'
        ? parseStats(match.home.id, hStats.value.data, hStats.value.meta)
        : EMPTY_STATS(match.home.id);
      const awayStats: TeamStats = aStats.status === 'fulfilled'
        ? parseStats(match.away.id, aStats.value.data, aStats.value.meta)
        : EMPTY_STATS(match.away.id);

      const homePlayers = hRoster.status === 'fulfilled'
        ? parseRoster(match.home.id, hRoster.value.data, inj)
        : [];
      const awayPlayers = aRoster.status === 'fulfilled'
        ? parseRoster(match.away.id, aRoster.value.data, inj)
        : [];

      const weather: WeatherData = w.status === 'fulfilled' && w.value
        ? w.value
        : { temperatureC: 15, windSpeedKph: 0, windGustKph: 0, precipitationMm: 0,
            isDome: stadium?.roof === 'dome', meta: makeMeta('Sin datos', 'unknown') };

      const errs: string[] = [];
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          const names = ['stats local', 'stats visitante', 'plantilla local',
            'plantilla visitante', 'lesiones', 'clima'];
          errs.push(`No disponible: ${names[i]}`);
        }
      });
      setNotes(errs);
      setCtx({ homeStats, awayStats, homePlayers, awayPlayers, weather });
      setLoading(false);
    })();
  }, [match.eventId]);

  if (loading) {
    return (
      <div className="p-6 text-center text-slate-500">
        <div className="text-sm">Analizando datos de {match.home.abbreviation} vs {match.away.abbreviation}…</div>
      </div>
    );
  }
  if (!ctx) return <div className="p-6 text-bad">Error cargando datos.</div>;

  return (
    <div className="p-4 space-y-4 pb-24">
      <div className="flex items-center justify-between">
        <button className="text-sm text-slate-400" onClick={onBack}>← Partidos</button>
        <h2 className="text-sm font-semibold">
          {match.away.abbreviation} @ {match.home.abbreviation}
        </h2>
        <div className="w-8" />
      </div>

      <div className="flex items-center justify-center gap-4 py-2">
        <TeamHeader team={match.away} />
        <div className="text-slate-500 text-xs">VS</div>
        <TeamHeader team={match.home} />
      </div>

      <div className="card text-xs space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Estadio</span>
          <span>{match.venue ?? '—'}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Fecha</span>
          <span>{new Date(match.date).toLocaleString('es-ES')}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Calidad datos local</span>
          <DataQualityBadge meta={ctx.homeStats.meta} compact />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Calidad datos visitante</span>
          <DataQualityBadge meta={ctx.awayStats.meta} compact />
        </div>
      </div>

      {notes.length > 0 && (
        <div className="card border-warn/40 text-xs text-warn space-y-1">
          {notes.map((n) => <div key={n}>⚠ {n}</div>)}
        </div>
      )}

      <ManualAdjustmentsPanel
        match={match}
        homeStats={ctx.homeStats}
        awayStats={ctx.awayStats}
        weather={ctx.weather}
        homePlayers={ctx.homePlayers}
        awayPlayers={ctx.awayPlayers}
        adjustments={adj}
        onChange={setAdj}
      />

      <div className="fixed bottom-0 left-0 right-0 p-3 bg-bg border-t border-slate-800">
        <button
          className="btn-primary w-full"
          onClick={() => onProceed(adj, ctx)}
        >
          Ejecutar predicción →
        </button>
      </div>
    </div>
  );
}

function TeamHeader({ team }: { team: MatchInfo['home'] }) {
  return (
    <div className="flex flex-col items-center gap-1">
      {team.logo && <img src={team.logo} alt={team.abbreviation} className="h-10 w-10" />}
      <div className="text-xs text-slate-400">{team.abbreviation}</div>
    </div>
  );
}

function parseStats(teamId: string, raw: any, meta: any): TeamStats {
  const cats: any[] = raw?.splits?.categories ?? [];
  const get = (name: string): number => {
    for (const c of cats) for (const s of c.stats ?? []) if (s.name === name) return Number(s.value) || 0;
    return 0;
  };
  const games = get('gamesPlayed') || 1;
  return {
    teamId,
    gamesPlayed: games,
    pointsFor: get('pointsPerGame') * games || get('pointsFor'),
    pointsAgainst: get('pointsAllowed') || 0,
    passYards: get('netPassingYards') || 0,
    rushYards: get('rushingYards') || 0,
    yardsPerPlay: get('yardsPerPlay') || 5.5,
    epaPerPlay: 0, passEpa: 0, rushEpa: 0,
    successRate: 0.45, explosiveRate: 0.12,
    thirdDownConv: get('thirdDownConvPct') || 0.40,
    redZoneTdRate: get('redZoneTouchdownPct') || 0.55,
    turnovers: get('turnovers') || 0,
    sackRate: 0.065, pressureRate: 0.25,
    pacePlaysPerGame: get('playsPerGame') || 64,
    restDays: 7,
    meta,
  };
}

function parseRoster(teamId: string, raw: any, injRes: PromiseSettledResult<any>): PlayerInfo[] {
  const statusById = new Map<string, PlayerInfo['status']>();
  if (injRes.status === 'fulfilled') {
    for (const g of injRes.value.data?.injuries ?? []) {
      for (const i of g.injuries ?? []) {
        const id = i.athlete?.id;
        if (!id) continue;
        const st = (i.status ?? '').toUpperCase();
        statusById.set(
          id,
          st.includes('OUT') ? 'OUT' :
          st.includes('DOUBT') ? 'DOUBTFUL' :
          st.includes('QUEST') ? 'QUESTIONABLE' : 'ACTIVE'
        );
      }
    }
  }
  const out: PlayerInfo[] = [];
  for (const a of raw?.athletes ?? []) {
    const pos = (a.position?.abbreviation ?? '').toUpperCase();
    out.push({
      id: a.id, name: a.fullName,
      position: pos === 'QB' ? 'QB' : pos === 'RB' || pos === 'FB' || pos === 'HB' ? 'RB' :
                pos === 'WR' ? 'WR' : pos === 'TE' ? 'TE' : pos === 'K' || pos === 'PK' ? 'K' :
                ['DE','DT','LB','CB','S'].includes(pos) ? 'DEF' : 'OTHER',
      teamId,
      status: statusById.get(a.id) ?? 'ACTIVE',
      stats: {},
      meta: makeMeta('ESPN Roster'),
    });
  }
  return out;
}