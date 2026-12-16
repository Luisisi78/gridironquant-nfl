// nflverse publica CSV/Parquet en GitHub. Para móvil usamos los CSV agregados
// por temporada (small endpoint). Se cachean por temporada.
import { cached } from './cache';
import { Capacitor } from '@capacitor/core';
import { CapacitorHttp } from '@capacitor/core';
import { processHistoricalElo, DEFAULT_ELO_CONFIG } from '../engine/elo';

const NFLVERSE_GAMES_URL =
  'https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv';

export interface NflverseTeamWeek {
  season: number;
  week: number;
  team: string;
  opponent_team: string;
  team_score: number;
  opponent_score: number;
  result: 'W' | 'L' | 'T';
  rest_days?: number;
  div_game?: number;
  home_team?: string;
  away_team?: string;
  gameday?: string;
  // Métricas avanzadas provistas por nflfastR (si están en el CSV):
  off_epa_per_play?: number;
  def_epa_per_play?: number;
  off_success_rate?: number;
  def_success_rate?: number;
  off_pass_epa?: number;
  off_rush_epa?: number;
  pace_plays?: number;
}

/**
 * Partido completo de games.csv con los campos que usa el ridge del total
 * (QB titular, descanso, techo, clima histórico). temp en °F y wind en mph,
 * como los publica nflverse. Marcadores null = partido aún no jugado.
 */
export interface NflverseGame {
  season: number;
  week: number;
  gameday: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  neutral: boolean;
  homeRest: number | null;
  awayRest: number | null;
  roof: string | null;
  tempF: number | null;
  windMph: number | null;
  homeQbId: string | null;
  awayQbId: string | null;
  homeQbName: string | null;
  awayQbName: string | null;
}

// Descarga CSV en crudo (native o web) y lo parsea a filas.
async function fetchCsv(url: string, timeoutMs = 20000): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url, responseType: 'text',
      connectTimeout: timeoutMs, readTimeout: timeoutMs,
    });
    if (res.status >= 400) throw new Error(`HTTP ${res.status} ${url}`);
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]);
  const out: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length !== header.length) continue;
    const row: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) row[header[j]] = cols[j];
    out.push(row);
  }
  return out;
}

function splitCsvLine(line: string): string[] {
  const res: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      res.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  res.push(cur);
  return res;
}

const numOrNull = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const strOrNull = (v: string | undefined): string | null =>
  v === undefined || v === '' ? null : v;

/**
 * Descarga y cachea games.csv (asset del release "schedules"; la ruta
 * raw.githubusercontent.com/.../releases/games/games.csv devuelve 404):
 *   https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv
 * Solo temporadas recientes: el CSV trae desde 1999 y para Elo/ridge basta
 * la ventana reciente; además evita procesar miles de filas.
 */
async function fetchGameRows(force = false): Promise<NflverseGame[]> {
  return cached(
    'nflverse:game-rows',
    async () => {
      const csv = await fetchCsv(NFLVERSE_GAMES_URL);
      const rows = parseCsv(csv);
      const maxSeason = Math.max(...rows.map((r) => Number(r.season) || 0));
      const out: NflverseGame[] = [];
      for (const r of rows) {
        const season = Number(r.season);
        const week = Number(r.week);
        if (!season || !week || season < maxSeason - 5) continue;
        if (!r.home_team || !r.away_team || !r.gameday) continue;
        out.push({
          season, week, gameday: r.gameday,
          homeTeam: r.home_team, awayTeam: r.away_team,
          homeScore: numOrNull(r.home_score),
          awayScore: numOrNull(r.away_score),
          neutral: (r.location ?? '').toLowerCase() === 'neutral',
          homeRest: numOrNull(r.home_rest),
          awayRest: numOrNull(r.away_rest),
          roof: strOrNull(r.roof),
          tempF: numOrNull(r.temp),
          windMph: numOrNull(r.wind),
          homeQbId: strOrNull(r.home_qb_id),
          awayQbId: strOrNull(r.away_qb_id),
          homeQbName: strOrNull(r.home_qb_name),
          awayQbName: strOrNull(r.away_qb_name),
        });
      }
      return out;
    },
    1000 * 60 * 60 * 24, // 24 h
    force
  );
}

/** Partidos completos (jugados y futuros) de las últimas 6 temporadas. */
export async function fetchNflverseGameRows(force = false): Promise<NflverseGame[]> {
  return fetchGameRows(force);
}

/** Resultados históricos como 2 filas por partido (una por equipo). */
export async function fetchNflverseGames(force = false): Promise<NflverseTeamWeek[]> {
  const games = await fetchGameRows(force);
  const mapped: NflverseTeamWeek[] = [];
  for (const g of games) {
    if (g.homeScore === null || g.awayScore === null) continue;
    mapped.push({
      season: g.season, week: g.week, team: g.homeTeam, opponent_team: g.awayTeam,
      team_score: g.homeScore, opponent_score: g.awayScore,
      result: g.homeScore > g.awayScore ? 'W' : g.homeScore < g.awayScore ? 'L' : 'T',
      home_team: g.homeTeam, away_team: g.awayTeam, gameday: g.gameday,
    });
    mapped.push({
      season: g.season, week: g.week, team: g.awayTeam, opponent_team: g.homeTeam,
      team_score: g.awayScore, opponent_score: g.homeScore,
      result: g.awayScore > g.homeScore ? 'W' : g.awayScore < g.homeScore ? 'L' : 'T',
      home_team: g.homeTeam, away_team: g.awayTeam, gameday: g.gameday,
    });
  }
  return mapped;
}

/**
 * Mapa Elo inicial por equipo usando histórico nflverse.
 * Delega en el motor Elo 538 (src/engine/elo.ts) para no tener dos
 * implementaciones divergentes.
 */
export function computeInitialElos(
  games: NflverseTeamWeek[],
  k = DEFAULT_ELO_CONFIG.k,
  hfa = DEFAULT_ELO_CONFIG.hfa
): Record<string, number> {
  const seen = new Set<string>();
  const eloGames = [];
  for (const g of games) {
    if (g.team !== g.home_team) continue; // una fila por partido: la del local
    const key = `${g.season}-${g.week}-${g.home_team}-${g.away_team}`;
    if (seen.has(key)) continue;
    seen.add(key);
    eloGames.push({
      dateIso: g.gameday ? `${g.gameday}T00:00:00Z` : `${g.season}-09-01T00:00:00Z`,
      homeTeam: g.home_team!,
      awayTeam: g.away_team!,
      homeScore: g.team_score,
      awayScore: g.opponent_score,
    });
  }
  return processHistoricalElo(eloGames, { ...DEFAULT_ELO_CONFIG, k, hfa }).ratings;
}
