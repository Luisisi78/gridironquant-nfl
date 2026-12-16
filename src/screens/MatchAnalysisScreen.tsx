import { useEffect, useState } from 'react';
import { MatchInfo, TeamStats, PlayerInfo, WeatherData } from '../types';
import { ManualAdjustments } from '../types/prediction';
import {
  fetchTeamStats, fetchTeamRoster, fetchInjuries,
  extractAthletes,
} from '../services/espnService';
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

      const homeStats = hStats.status === 'fulfilled'
        ? statsFromFlat(hStats.value.data, match.home.id, hStats.value.meta)
        : EMPTY_STATS(match.home.id);
      const awayStats = aStats.status === 'fulfilled'
        ? statsFromFlat(aStats.value.data, match.away.id, aStats.value.meta)
        : EMPTY_STATS(match.away.id);

      const statusByPlayerId = new Map<string, PlayerInfo['status']>();
      if (inj.status === 'fulfilled') {
        for (const g of inj.value.data?.injuries ?? []) {
          for (const i of g.injuries ?? []) {
            const id = i.athlete?.id;
            if (!id) continue;
            const st = (i.status ?? '').toUpperCase();
            statusByPlayerId.set(
              id,
              st.includes('OUT') ? 'OUT' :
              st.includes('DOUBT') ? 'DOUBTFUL' :
              st.includes('QUEST') ? 'QUESTIONABLE' : 'ACTIVE'
            );
          }
        }
      }

      const homePlayers = hRoster.status === 'fulfilled'
        ? buildPlayers(match.home.id, hRoster.value.data, statusByPlayerId, hRoster.value.meta)
        : [];
      const awayPlayers = aRoster.status === 'fulfilled'
        ? buildPlayers(match.away.id, aRoster.value.data, statusByPlayerId, aRoster.value.meta)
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
      if (homePlayers.length === 0) errs.push('Plantilla local vacía (revisa conexión o caché).');
      if (awayPlayers.length === 0) errs.push('Plantilla visitante vacía (revisa conexión o caché).');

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
        <h2 className="text-sm font-semibold">{match.away.abbreviation} @ {match.home.abbreviation}</h2>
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
        <button className="btn-primary w-full" onClick={() => onProceed(adj, ctx)}>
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

function statsFromFlat(flat: Record<string, number>, teamId: string, meta: any): TeamStats {
  const get = (...names: string[]): number => {
    for (const n of names) {
      const v = flat[n.toLowerCase()];
      if (Number.isFinite(v)) return v;
    }
    return NaN;
  };
  const w = get('wins', 'win'); const l = get('losses', 'loss'); const t = get('ties', 'tie');
  let games = get('gamesplayed');
  if (!Number.isFinite(games)) games = (Number.isFinite(w) ? w : 0) + (Number.isFinite(l) ? l : 0) + (Number.isFinite(t) ? t : 0);
  if (!Number.isFinite(games) || games <= 0) games = 17;
  const ppg = get('pointspergame', 'avgpointspergame', 'ppg');
  const papg = get('pointsallowedpergame', 'avgpointsallowedpergame', 'papg');
  const passYpg = get('netpassingyardspergame', 'passingyardspergame', 'passypg');
  const rushYpg = get('rushingyardspergame', 'rushypg');
  const third = get('thirddownconvpct', 'thirddownefficiency');
  const rz = get('redzonetouchdownpct', 'redzonetd');
  const to = get('turnovers', 'giveaways');
  const plays = get('playspergame');
  const sack = get('sacksallowedpergame');
  return {
    teamId, gamesPlayed: games,
    pointsFor: Number.isFinite(ppg) ? ppg * games : 0,
    pointsAgainst: Number.isFinite(papg) ? papg * games : 0,
    passYards: Number.isFinite(passYpg) ? passYpg * games : 0,
    rushYards: Number.isFinite(rushYpg) ? rushYpg * games : 0,
    yardsPerPlay: 5.5,
    epaPerPlay: 0, passEpa: 0, rushEpa: 0,
    successRate: 0.45, explosiveRate: 0.12,
    thirdDownConv: Number.isFinite(third) ? third : 0.40,
    redZoneTdRate: Number.isFinite(rz) ? rz : 0.55,
    turnovers: Number.isFinite(to) ? to : 0,
    sackRate: Number.isFinite(sack) && Number.isFinite(plays) ? sack / Math.max(1, plays) : 0.065,
    pressureRate: 0.25,
    pacePlaysPerGame: Number.isFinite(plays) ? plays : 64,
    restDays: 7,
    meta,
  };
}

function buildPlayers(
  teamId: string, raw: any,
  statusByPlayerId: Map<string, PlayerInfo['status']>, meta: any
): PlayerInfo[] {
  const athletes = extractAthletes(raw);
  const out: PlayerInfo[] = [];
  for (const a of athletes) {
    const id = String(a.id ?? a.athlete?.id ?? '');
    const name = a.fullName ?? a.displayName ?? a.athlete?.fullName ?? '';
    const posAbbr = (a.position?.abbreviation ?? a.athlete?.position?.abbreviation ?? '').toUpperCase();
    if (!id || !name) continue;
    out.push({
      id, name,
      position: posAbbr === 'QB' ? 'QB'
        : posAbbr === 'RB' || posAbbr === 'HB' || posAbbr === 'FB' ? 'RB'
        : posAbbr === 'WR' ? 'WR'
        : posAbbr === 'TE' ? 'TE'
        : posAbbr === 'K' || posAbbr === 'PK' ? 'K'
        : ['DE','DT','LB','CB','S'].includes(posAbbr) ? 'DEF'
        : 'OTHER',
      teamId,
      status: statusByPlayerId.get(id) ?? 'ACTIVE',
      stats: {},
      meta,
    });
  }
  return out;
}