export interface Stadium {
  teamAbbr: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  altitudeM: number;
  surface: 'grass' | 'turf';
  roof: 'open' | 'dome' | 'retractable';
}

export const STADIUMS: Record<string, Stadium> = {
  ARI: { teamAbbr: 'ARI', name: 'State Farm Stadium', city: 'Glendale', latitude: 33.5276, longitude: -112.2626, altitudeM: 327, surface: 'grass', roof: 'retractable' },
  ATL: { teamAbbr: 'ATL', name: 'Mercedes-Benz Stadium', city: 'Atlanta', latitude: 33.7554, longitude: -84.4009, altitudeM: 320, surface: 'turf', roof: 'retractable' },
  BAL: { teamAbbr: 'BAL', name: 'M&T Bank Stadium', city: 'Baltimore', latitude: 39.2779, longitude: -76.6227, altitudeM: 10, surface: 'grass', roof: 'open' },
  BUF: { teamAbbr: 'BUF', name: 'Highmark Stadium', city: 'Orchard Park', latitude: 42.7738, longitude: -78.7869, altitudeM: 178, surface: 'turf', roof: 'open' },
  CAR: { teamAbbr: 'CAR', name: 'Bank of America Stadium', city: 'Charlotte', latitude: 35.2258, longitude: -80.8528, altitudeM: 229, surface: 'grass', roof: 'open' },
  CHI: { teamAbbr: 'CHI', name: 'Soldier Field', city: 'Chicago', latitude: 41.8623, longitude: -87.6167, altitudeM: 180, surface: 'grass', roof: 'open' },
  CIN: { teamAbbr: 'CIN', name: 'Paycor Stadium', city: 'Cincinnati', latitude: 39.0954, longitude: -84.5160, altitudeM: 150, surface: 'turf', roof: 'open' },
  CLE: { teamAbbr: 'CLE', name: 'Cleveland Browns Stadium', city: 'Cleveland', latitude: 41.5061, longitude: -81.6995, altitudeM: 180, surface: 'grass', roof: 'open' },
  DAL: { teamAbbr: 'DAL', name: 'AT&T Stadium', city: 'Arlington', latitude: 32.7473, longitude: -97.0945, altitudeM: 180, surface: 'turf', roof: 'retractable' },
  DEN: { teamAbbr: 'DEN', name: 'Empower Field at Mile High', city: 'Denver', latitude: 39.7439, longitude: -105.0201, altitudeM: 1609, surface: 'grass', roof: 'open' },
  DET: { teamAbbr: 'DET', name: 'Ford Field', city: 'Detroit', latitude: 42.3400, longitude: -83.0456, altitudeM: 180, surface: 'turf', roof: 'dome' },
  GB:  { teamAbbr: 'GB',  name: 'Lambeau Field', city: 'Green Bay', latitude: 44.5013, longitude: -88.0622, altitudeM: 180, surface: 'grass', roof: 'open' },
  HOU: { teamAbbr: 'HOU', name: 'NRG Stadium', city: 'Houston', latitude: 29.6847, longitude: -95.4107, altitudeM: 15, surface: 'turf', roof: 'retractable' },
  IND: { teamAbbr: 'IND', name: 'Lucas Oil Stadium', city: 'Indianapolis', latitude: 39.7601, longitude: -86.1639, altitudeM: 216, surface: 'turf', roof: 'retractable' },
  JAX: { teamAbbr: 'JAX', name: 'EverBank Stadium', city: 'Jacksonville', latitude: 30.3239, longitude: -81.6373, altitudeM: 10, surface: 'grass', roof: 'open' },
  KC:  { teamAbbr: 'KC',  name: 'GEHA Field at Arrowhead', city: 'Kansas City', latitude: 39.0489, longitude: -94.4839, altitudeM: 270, surface: 'grass', roof: 'open' },
  LV:  { teamAbbr: 'LV',  name: 'Allegiant Stadium', city: 'Las Vegas', latitude: 36.0909, longitude: -115.1833, altitudeM: 640, surface: 'turf', roof: 'dome' },
  LAC: { teamAbbr: 'LAC', name: 'SoFi Stadium', city: 'Inglewood', latitude: 33.9535, longitude: -118.3392, altitudeM: 40, surface: 'turf', roof: 'dome' },
  LAR: { teamAbbr: 'LAR', name: 'SoFi Stadium', city: 'Inglewood', latitude: 33.9535, longitude: -118.3392, altitudeM: 40, surface: 'turf', roof: 'dome' },
  MIA: { teamAbbr: 'MIA', name: 'Hard Rock Stadium', city: 'Miami Gardens', latitude: 25.9580, longitude: -80.2389, altitudeM: 5, surface: 'grass', roof: 'open' },
  MIN: { teamAbbr: 'MIN', name: 'U.S. Bank Stadium', city: 'Minneapolis', latitude: 44.9738, longitude: -93.2576, altitudeM: 250, surface: 'turf', roof: 'dome' },
  NE:  { teamAbbr: 'NE',  name: 'Gillette Stadium', city: 'Foxborough', latitude: 42.0909, longitude: -71.2643, altitudeM: 60, surface: 'turf', roof: 'open' },
  NO:  { teamAbbr: 'NO',  name: 'Caesars Superdome', city: 'New Orleans', latitude: 29.9511, longitude: -90.0812, altitudeM: 3, surface: 'turf', roof: 'dome' },
  NYG: { teamAbbr: 'NYG', name: 'MetLife Stadium', city: 'East Rutherford', latitude: 40.8135, longitude: -74.0745, altitudeM: 5, surface: 'turf', roof: 'open' },
  NYJ: { teamAbbr: 'NYJ', name: 'MetLife Stadium', city: 'East Rutherford', latitude: 40.8135, longitude: -74.0745, altitudeM: 5, surface: 'turf', roof: 'open' },
  PHI: { teamAbbr: 'PHI', name: 'Lincoln Financial Field', city: 'Philadelphia', latitude: 39.9008, longitude: -75.1675, altitudeM: 10, surface: 'grass', roof: 'open' },
  PIT: { teamAbbr: 'PIT', name: 'Acrisure Stadium', city: 'Pittsburgh', latitude: 40.4468, longitude: -80.0158, altitudeM: 230, surface: 'grass', roof: 'open' },
  SF:  { teamAbbr: 'SF',  name: "Levi's Stadium", city: 'Santa Clara', latitude: 37.4033, longitude: -121.9694, altitudeM: 5, surface: 'grass', roof: 'open' },
  SEA: { teamAbbr: 'SEA', name: 'Lumen Field', city: 'Seattle', latitude: 47.5952, longitude: -122.3316, altitudeM: 5, surface: 'turf', roof: 'open' },
  TB:  { teamAbbr: 'TB',  name: 'Raymond James Stadium', city: 'Tampa', latitude: 27.9759, longitude: -82.5033, altitudeM: 5, surface: 'grass', roof: 'open' },
  TEN: { teamAbbr: 'TEN', name: 'Nissan Stadium', city: 'Nashville', latitude: 36.1665, longitude: -86.7713, altitudeM: 130, surface: 'grass', roof: 'open' },
  WAS: { teamAbbr: 'WAS', name: 'Northwest Stadium', city: 'Landover', latitude: 38.9077, longitude: -76.8645, altitudeM: 40, surface: 'grass', roof: 'open' },
};

export function getStadium(teamAbbr: string): Stadium | undefined {
  const abbr = teamAbbr.toUpperCase();
  // ESPN usa WSH; la tabla (y nflverse) usa WAS.
  return STADIUMS[abbr === 'WSH' ? 'WAS' : abbr];
}