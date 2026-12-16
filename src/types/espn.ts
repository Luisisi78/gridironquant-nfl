export interface ESPNScoreboardResponse {
  events: ESPNEvent[];
}

export interface ESPNEvent {
  id: string;
  date: string;
  name: string;
  shortName: string;
  competitions: ESPNCompetition[];
  status: { type: { state: 'pre' | 'in' | 'post'; completed: boolean } };
}

export interface ESPNCompetition {
  id: string;
  venue?: { fullName: string; address?: { city: string; country: string } };
  competitors: ESPNCompetitor[];
  status: { type: { state: 'pre' | 'in' | 'post'; completed: boolean; detail: string } };
  neutralSite?: boolean;
}

export interface ESPNCompetitor {
  id: string;
  homeAway: 'home' | 'away';
  team: {
    id: string;
    abbreviation: string;
    name: string;
    displayName: string;
    logo?: string;
    color?: string;
  };
  score?: string;
  records?: Array<{ summary: string; type: string }>;
}

export interface ESPNTeamStatsResponse {
  splits?: { categories?: ESPNStatCategory[] };
}

export interface ESPNStatCategory {
  name: string;
  stats: Array<{ name: string; value: number; displayValue?: string }>;
}

export interface ESPNTeamRosterResponse {
  athletes?: Array<{
    id: string;
    fullName: string;
    position?: { abbreviation: string };
    statistics?: { splits?: { categories?: ESPNStatCategory[] } };
  }>;
}

export interface ESPNInjuriesResponse {
  injuries?: Array<{
    team: { id: string; abbreviation: string };
    injuries: Array<{
      athlete: { id: string; fullName: string; position?: { abbreviation: string } };
      status: string;
      details?: { type?: string };
    }>;
  }>;
}