// nflverse publica CSV/Parquet en GitHub. Para móvil usamos los CSV agregados
// por temporada (small endpoint). Se cachean por temporada.
import { cached } from './cache';
import { Capacitor } from '@capacitor/core';
import { CapacitorHttp } from '@capacitor/core';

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

/**
 * Descarga y cachea los resultados históricos de una temporada desde nflverse
 * (archivo `games.csv` del repositorio `nflverse-data`).
 * URL pública sin API Key (asset del release "schedules"; la ruta
 * raw.githubusercontent.com/.../releases/games/games.csv devuelve 404):
 *   https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv
 */
export async function fetchNflverseGames(force = false): Promise<NflverseTeamWeek[]> {
  const key = 'nflverse:games';
  return cached(
    key,
    async () => {
      const url = NFLVERSE_GAMES_URL;
      const csv = await fetchCsv(url);
      const rows = parseCsv(csv);
      const mapped: NflverseTeamWeek[] = [];
      // Solo temporadas recientes: el CSV trae desde 1999 y para Elo basta
      // la ventana de entrenamiento; además evita procesar miles de filas.
      const maxSeason = Math.max(...rows.map((r) => Number(r.season) || 0));
      for (const r of rows) {
        if (Number(r.season) < maxSeason - 5) continue;
        const season = Number(r.season);
        const week = Number(r.week);
        if (!season || !week) continue;
        const home = r.home_team;
        const away = r.away_team;
        const homeScore = Number(r.home_score);
        const awayScore = Number(r.away_score);
        if (!home || !away || Number.isNaN(homeScore) || Number.isNaN(awayScore)) continue;

        // Fila para el equipo local
        mapped.push({
          season, week, team: home, opponent_team: away,
          team_score: homeScore, opponent_score: awayScore,
          result: homeScore > awayScore ? 'W' : homeScore < awayScore ? 'L' : 'T',
          home_team: home, away_team: away, gameday: r.gameday,
        });
        // Fila para el equipo visitante
        mapped.push({
          season, week, team: away, opponent_team: home,
          team_score: awayScore, opponent_score: homeScore,
          result: awayScore > homeScore ? 'W' : awayScore < homeScore ? 'L' : 'T',
          home_team: home, away_team: away, gameday: r.gameday,
        });
      }
      return mapped;
    },
    1000 * 60 * 60 * 24, // 24 h
    force
  );
}

/** Construye un mapa Elo inicial por equipo usando histórico nflverse. */
export function computeInitialElos(
  games: NflverseTeamWeek[],
  k = 20,
  hfa = 55
): Record<string, number> {
  const elo: Record<string, number> = {};
  const get = (t: string) => elo[t] ?? 1500;
  const seen = new Set<string>();
  const ordered = [...games].sort((a, b) => (a.season - b.season) || (a.week - b.week));

  for (const g of ordered) {
    if (g.team > g.opponent_team) continue; // procesar cada partido una vez
    const key = `${g.season}-${g.week}-${g.home_team}-${g.away_team}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const home = g.home_team!; const away = g.away_team!;
    const rHome = get(home); const rAway = get(away);
    const expHome = 1 / (1 + Math.pow(10, (rAway - (rHome + hfa)) / 400));
    const homeWon = g.team_score > g.opponent_score || (g.team === home && g.result === 'W');
    const score = g.team === home
      ? (g.team_score > g.opponent_score ? 1 : g.team_score < g.opponent_score ? 0 : 0.5)
      : (g.team_score > g.opponent_score ? 1 : g.team_score < g.opponent_score ? 0 : 0.5);

    // MOV multiplier (538-style simplificado)
    const winnerScore = Math.max(g.team_score, g.opponent_score);
    const loserScore = Math.min(g.team_score, g.opponent_score);
    const mov = winnerScore - loserScore;
    const movMult = Math.log(Math.abs(mov) + 1) * 2.2 / (Math.abs(rHome - rAway) * 0.001 + 2.2);

    const delta = k * movMult * (score - expHome);
    elo[home] = rHome + delta;
    elo[away] = rAway - delta;
    void homeWon;
  }
  return elo;
}