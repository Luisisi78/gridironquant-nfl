import { httpGetJson } from './http';
import { cached } from './cache';
import {
  ESPNScoreboardResponse, ESPNEvent, ESPNTeamStatsResponse,
  ESPNTeamRosterResponse, ESPNInjuriesResponse,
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
  const url = dates
    ? `${BASE}/scoreboard?dates=${dates}`
    : `${BASE}/scoreboard`;
  const key = `espn:scoreboard:${dates ?? 'current'}`;
  const data = await cached(
    key,
    () => httpGetJson<ESPNScoreboardResponse>(url),
    1000 * 60 * 15,
    force
  );
  return (data.events ?? []).map(mapEvent).filter((m): m is MatchInfo => m !== null);
}

export async function fetchEventSummary(eventId: string, force = false) {
  return cached(
    `espn:summary:${eventId}`,
    () => httpGetJson<any>(`${BASE}/summary?event=${eventId}`),
    1000 * 60 * 30,
    force
  );
}

export async function fetchTeamStats(teamId: string, force = false) {
  const key = `espn:teamstats:${teamId}`;
  return cached(
    key,
    async () => {
      const data = await httpGetJson<ESPNTeamStatsResponse>(
        `${BASE}/teams/${teamId}/statistics`
      );
      return { data, meta: makeMeta('ESPN Team Statistics') };
    },
    1000 * 60 * 60 * 6,
    force
  );
}

export async function fetchTeamRoster(teamId: string, force = false) {
  const key = `espn:roster:${teamId}`;
  return cached(
    key,
    async () => {
      const data = await httpGetJson<ESPNTeamRosterResponse>(
        `${BASE}/teams/${teamId}?enable=roster`
      );
      return { data, meta: makeMeta('ESPN Roster') };
    },
    1000 * 60 * 60 * 12,
    force
  );
}

export async function fetchInjuries(force = false) {
  const key = 'espn:injuries';
  return cached(
    key,
    async () => {
      const data = await httpGetJson<ESPNInjuriesResponse>(`${BASE}/injuries`);
      return { data, meta: makeMeta('ESPN Injuries') };
    },
    1000 * 60 * 60 * 3,
    force
  );
}