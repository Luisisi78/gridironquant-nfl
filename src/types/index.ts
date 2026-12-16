export type DataStatus = 'verified' | 'imputed' | 'manual' | 'stale' | 'unknown';

export interface DataMeta {
  source: string;
  updatedAt: string; // ISO
  status: DataStatus;
}

export interface TeamInfo {
  id: string;
  abbreviation: string;
  name: string;
  displayName: string;
  logo?: string;
  color?: string;
}

export interface MatchInfo {
  eventId: string;
  date: string; // ISO UTC
  status: 'pre' | 'in' | 'post';
  venue?: string;
  neutralSite?: boolean;
  home: TeamInfo;
  away: TeamInfo;
  homeScore?: number;
  awayScore?: number;
}

export interface TeamStats {
  teamId: string;
  gamesPlayed: number;
  pointsFor: number;
  pointsAgainst: number;
  passYards: number;
  rushYards: number;
  /** Yardas por partido (ESPN netPassingYardsPerGame / rushingYardsPerGame
   *  y opp_* de results.opponent). undefined = ESPN no lo dio. */
  passYardsPerGame?: number;
  rushYardsPerGame?: number;
  passYardsAllowedPerGame?: number;
  rushYardsAllowedPerGame?: number;
  yardsPerPlay: number;
  epaPerPlay: number;
  passEpa: number;
  rushEpa: number;
  successRate: number;
  explosiveRate: number;
  thirdDownConv: number;
  redZoneTdRate: number;
  turnovers: number;
  sackRate: number;
  pressureRate: number;
  pacePlaysPerGame: number;
  restDays: number;
  meta: DataMeta;
}

export interface PlayerInfo {
  id: string;
  name: string;
  position: 'QB' | 'RB' | 'WR' | 'TE' | 'K' | 'DEF' | 'OTHER';
  teamId: string;
  status: 'ACTIVE' | 'QUESTIONABLE' | 'DOUBTFUL' | 'OUT';
  snapShare?: number;
  targetShare?: number;
  carryShare?: number;
  routeParticipation?: number;
  stats: {
    passAttempts?: number;
    passYards?: number;
    passTds?: number;
    interceptions?: number;
    rushAttempts?: number;
    rushYards?: number;
    rushTds?: number;
    targets?: number;
    receptions?: number;
    recYards?: number;
    recTds?: number;
    epaPerDropback?: number;
    cpoe?: number;
    passerRating?: number;
    yardsPerAttempt?: number;
    sackRate?: number;
    interceptionRate?: number;
  };
  meta: DataMeta;
}

export interface WeatherData {
  temperatureC: number;
  windSpeedKph: number;
  windGustKph: number;
  precipitationMm: number;
  isDome: boolean;
  meta: DataMeta;
}