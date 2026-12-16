import { httpGetJson } from './http';
import { cached } from './cache';
import {
  ESPNScoreboardResponse, ESPNEvent,
} from '../types/espn';
import { MatchInfo, TeamInfo } from '../types';
import { makeMeta } from './dataQuality';

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';

function mapTeam(c: ESPNEvent['competitions'][0]['competitors'][0]): TeamInfo {
  return {
    id: c.team.id,
    abbreviation: c.team.abbreviation,
    name: c.team.name,
    displayName: c.team.displayName,
    logo: c.team.logo,
    color: c.team.color,
  };
}

export function mapEvent(ev: ESPNEvent): MatchInfo | null {
  const comp = ev.competitions?.[0];
  if (!comp) return null;
  const home = comp.competitors.find((c) => c.homeAway === 'home');
  const away = comp.competitors.find((c) => c.homeAway === 'away');
  if (!home || !away) return null;
  const state = comp.status?.type?.state ?? ev.status?.type?.state ?? 'pre';
  return {
    eventId: ev.id,
    date: ev.date,
    status: state === 'pre' ? 'pre' : state === 'in' ? 'in' : 'post',
    venue: comp.venue?.fullName,
    neutralSite: comp.neutralSite,
    home: mapTeam(home),
    away: mapTeam(away),
    homeScore: home.score ? Number(home.score) : undefined,
    awayScore: away.score ? Number(away.score) : undefined,
  };
}

export async function fetchScoreboard(dates?: string, force = false): Promise<MatchInfo[]> {
  const url = dates ? `${BASE}/scoreboard?dates=${dates}` : `${BASE}/scoreboard`;
  const key = `espn:scoreboard:${dates ?? 'current'}`;
  const data = await cached(key, () => httpGetJson<ESPNScoreboardResponse>(url), 1000 * 60 * 15, force);
  return (data.events ?? []).map(mapEvent).filter((m): m is MatchInfo => m !== null);
}

export async function fetchEventSummary(eventId: string, force = false) {
  return cached(
    `espn:summary:${eventId}`,
    async () => ({ data: await httpGetJson<any>(`${BASE}/summary?event=${eventId}`), meta: makeMeta('ESPN Summary') }),
    1000 * 60 * 30, force
  );
}

/**
 * Estadísticas reales del equipo.
 * ESPN puede devolver dos formas:
 *   A) /teams/{id}/statistics → { results: { stats: { categories: [...] } } }  (v3/site)
 *   B) { splits: { categories: [...] } }                                      (algunos proxies)
 * Y también caemos a /teams/{id} que trae `team.record.items[].stats` y `team.statistics`.
 * Aquí normalizamos TODO a un objeto plano { name: value }.
 */
export async function fetchTeamStats(teamId: string, force = false) {
  const key = `espn:teamstats:v2:${teamId}`;
  return cached(
    key,
    async () => {
      const candidates = [
        `${BASE}/teams/${teamId}/statistics`,
        `${BASE}/teams/${teamId}`,
      ];
      let lastErr: unknown = null;
      for (const url of candidates) {
        try {
          const data = await httpGetJson<any>(url);
          const flat = flattenTeamStats(data);
          if (Object.keys(flat).length > 0) {
            return { data: flat, meta: makeMeta('ESPN Team Statistics') };
          }
        } catch (e) { lastErr = e; }
      }
      throw lastErr ?? new Error(`Sin stats para team ${teamId}`);
    },
    1000 * 60 * 60 * 6, force
  );
}

/** Extrae un mapa plano { statName: number } de cualquier forma de respuesta ESPN. */
export function flattenTeamStats(raw: any): Record<string, number> {
  const out: Record<string, number> = {};

  const visitCategory = (cat: any, prefix = '') => {
    for (const s of cat?.stats ?? []) {
      const name = String(s?.name ?? s?.shortDisplayName ?? '').toLowerCase();
      if (!name) continue;
      const val = Number(s?.value ?? s?.displayValue);
      if (Number.isFinite(val)) out[prefix + name] = val;
    }
  };

  const visitSplits = (splits: any) => {
    for (const c of splits?.categories ?? []) visitCategory(c);
  };

  // Forma A: results.stats.categories (propias) y results.opponent
  // (del rival: ahí vive p. ej. totalPointsPerGame permitido).
  if (raw?.results?.stats) {
    for (const c of raw.results.stats.categories ?? []) visitCategory(c);
  }
  if (Array.isArray(raw?.results?.opponent)) {
    for (const c of raw.results.opponent) visitCategory(c, 'opp_');
  }
  // Forma B: splits.categories
  if (raw?.splits) visitSplits(raw.splits);
  // Forma C: team.statistics.splits
  if (raw?.team?.statistics?.splits) visitSplits(raw.team.statistics.splits);
  // Forma D: statistics.splits
  if (raw?.statistics?.splits) visitSplits(raw.statistics.splits);
  // Forma E: arrays de stats sueltos
  for (const s of raw?.statistics ?? []) {
    const name = String(s?.name ?? '').toLowerCase();
    const val = Number(s?.value);
    if (name && Number.isFinite(val)) out[name] = val;
  }
  // Forma F: team.record.items[0].stats (W-L, PPG, etc.)
  for (const item of raw?.team?.record?.items ?? raw?.record?.items ?? []) {
    for (const s of item?.stats ?? []) {
      const name = String(s?.name ?? '').toLowerCase();
      const val = Number(s?.value);
      if (name && Number.isFinite(val)) out[name] = val;
    }
  }
  return out;
}

/**
 * Roster real del equipo.
 * - Intenta primero /teams/{id}?enable=roster
 * - Si no hay atletas, cae a /teams/{id}/roster
 * - Si aún vacío, usa el summary de un evento reciente (endpoint por evento).
 * Devuelve array plano de atletas con id, fullName, position.
 */
export async function fetchTeamRoster(teamId: string, force = false) {
  const key = `espn:roster:v2:${teamId}`;
  return cached(
    key,
    async () => {
      const urls = [
        `${BASE}/teams/${teamId}?enable=roster`,
        `${BASE}/teams/${teamId}/roster`,
      ];
      for (const url of urls) {
        try {
          const data = await httpGetJson<any>(url);
          const athletes = extractAthletes(data);
          if (athletes.length > 0) {
            return { data: { athletes }, meta: makeMeta('ESPN Roster') };
          }
        } catch { /* sigue */ }
      }
      throw new Error(`Roster vacío para team ${teamId}`);
    },
    1000 * 60 * 60 * 12, force
  );
}

/** Extrae atletas de cualquier forma de respuesta ESPN. */
export function extractAthletes(raw: any): any[] {
  if (Array.isArray(raw?.athletes) && raw.athletes.length > 0) return raw.athletes;
  if (Array.isArray(raw?.team?.athletes) && raw.team.athletes.length > 0) return raw.team.athletes;
  if (Array.isArray(raw?.items) && raw.items.length > 0) {
    // /roster suele agrupar por posición: items:[{position, athletes:[...]}]
    const flat: any[] = [];
    for (const grp of raw.items) {
      if (Array.isArray(grp?.athletes)) flat.push(...grp.athletes);
      else if (grp?.id && grp?.fullName) flat.push(grp);
    }
    if (flat.length > 0) return flat;
  }
  if (Array.isArray(raw?.positions)) {
    const flat: any[] = [];
    for (const grp of raw.positions) if (Array.isArray(grp?.athletes)) flat.push(...grp.athletes);
    if (flat.length > 0) return flat;
  }
  return [];
}

export async function fetchInjuries(force = false) {
  const key = 'espn:injuries';
  return cached(
    key,
    async () => ({
      data: await httpGetJson<any>(`${BASE}/injuries`),
      meta: makeMeta('ESPN Injuries'),
    }),
    1000 * 60 * 60 * 3, force
  );
}