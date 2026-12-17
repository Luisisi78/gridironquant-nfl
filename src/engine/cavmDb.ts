/**
 * GQ-CAVM-DB runtime.
 * Port of the trained sklearn HistGradientBoosting pipelines to TypeScript.
 * Missing feature values are imputed with the training medians and accompanied
 * by the same missingness indicators used during training.
 */
import { ModelPrediction } from '../types/models';
import { TeamStats, PlayerInfo, WeatherData, MatchInfo } from '../types';
import { marginToWinProb } from './ensemble';

type Node = { leaf: number } | { f: number; bt: number; l: number; r: number };
type Hgb = {
  baseline: number; medians: number[]; indicatorFeatures: number[];
  binThresholds: number[][]; rawFeatureCount: number; trees: Node[][];
};
type Bundle = {
  version: string; trainedAt: string; trainingSample: number;
  evaluationSeasons: string[]; featureOrder: string[];
  margin: Hgb; total: Hgb;
};
let cached: Bundle | null = null;

async function loadBundle(): Promise<Bundle | null> {
  if (cached) return cached;
  try {
    const r = await fetch('/models/cavm_db.json');
    if (!r.ok) return null;
    cached = await r.json() as Bundle;
    return cached;
  } catch { return null; }
}

function predictHgb(model: Hgb, raw: number[]): number {
  const transformed = raw.map((v, i) => Number.isFinite(v) ? v : model.medians[i] ?? 0);
  for (const i of model.indicatorFeatures) transformed.push(Number.isFinite(raw[i]) ? 0 : 1);
  // sklearn HistGradientBoosting predicts over uint8 bins, not raw thresholds.
  const bins = transformed.map((value, feature) => {
    const cuts = model.binThresholds[feature] ?? [];
    let lo = 0, hi = cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (value >= cuts[mid]) lo = mid + 1; else hi = mid;
    }
    return lo;
  });
  let result = model.baseline;
  for (const tree of model.trees) {
    let nodeIndex = 0;
    for (let guard = 0; guard < tree.length + 1; guard++) {
      const node = tree[nodeIndex] as Node;
      if ('leaf' in node) { result += node.leaf; break; }
      nodeIndex = bins[node.f] <= node.bt ? node.l : node.r;
    }
  }
  return result;
}

function finite(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
}
function avg(total: number, games: number): number {
  return Number.isFinite(total) && games > 0 ? total / games : NaN;
}

export interface CavmInput {
  match: MatchInfo; home: TeamStats; away: TeamStats;
  homePlayers: PlayerInfo[]; awayPlayers: PlayerInfo[];
  weather: WeatherData; altitudeM: number;
}
export interface CavmResult {
  prediction: ModelPrediction; coverage: number; availableFeatures: number;
  totalFeatures: number; version: string; trainedSample: number;
  evaluationSeasons: string[];
}

export async function predictCavmDb(input: CavmInput): Promise<CavmResult | null> {
  const bundle = await loadBundle();
  if (!bundle) return null;
  const values: Record<string, number> = {};
  const set = (key: string, value: unknown) => {
    const n = finite(value); if (Number.isFinite(n)) values[key] = n;
  };
  const team = (side: 'H'|'A', s: TeamStats, players: PlayerInfo[]) => {
    const g = Math.max(0, s.gamesPlayed || 0);
    const perGame: Record<string, number> = {
      points_for: avg(s.pointsFor,g), points_against: avg(s.pointsAgainst,g),
      passing_yards: avg(s.passYards,g), rushing_yards: avg(s.rushYards,g),
      passing_epa: finite(s.passEpa), rushing_epa: finite(s.rushEpa),
      turnovers: avg(s.turnovers,g),
      total_yards: avg(s.passYards+s.rushYards,g),
    };
    // ESPN provides season-to-date aggregates, not exact rolling L4/L8.
    // They are explicitly proxies; unknown granular stats remain missing.
    for (const w of ['l4','l8']) {
      for (const [k,v] of Object.entries(perGame)) set(`${side}_${k}_${w}`,v);
    }
    set(`${side}_games_seen`,g);
    // Roster membership is not equivalent to game-day active status. Player
    // production, usage and active counts remain missing until a dated,
    // player-game/snap history can be joined by stable athlete ID.
    void players;
  };
  team('H',input.home,input.homePlayers); team('A',input.away,input.awayPlayers);

  const m=input.match, w=input.weather;
  set('temp_f',w.meta?.status==='unknown'?NaN:w.temperatureC*9/5+32);
  set('wind_mph',w.meta?.status==='unknown'?NaN:w.windSpeedKph*0.621371);
  set('altitude_m',input.altitudeM);
  if (input.home.meta?.status !== 'unknown' && input.away.meta?.status !== 'unknown') {
    set('home_rest',input.home.restDays); set('away_rest',input.away.restDays);
    set('rest_diff',input.home.restDays-input.away.restDays);
  }
  set('is_dome',w.isDome?1:0); set('is_neutral',m.neutralSite?1:0);
  // week/season_progress se dejan missing: inferirlos desde calendario sería
  // impreciso para semanas especiales y postergaciones.
  const homePPG=avg(input.home.pointsFor,input.home.gamesPlayed);
  const awayPPG=avg(input.away.pointsFor,input.away.gamesPlayed);
  const homePAPG=avg(input.home.pointsAgainst,input.home.gamesPlayed);
  const awayPAPG=avg(input.away.pointsAgainst,input.away.gamesPlayed);
  set('match_points_for_diff',homePPG-awayPPG);
  set('match_points_against_diff',homePAPG-awayPAPG);
  set('match_passing_epa_diff',input.home.passEpa-input.away.passEpa);
  set('match_rushing_epa_diff',input.home.rushEpa-input.away.rushEpa);
  set('match_def_sacks_diff',NaN); set('match_def_qb_hits_diff',NaN);

  const raw=bundle.featureOrder.map(name => Object.prototype.hasOwnProperty.call(values,name) ? values[name] : NaN);
  const availableFeatures=raw.filter(Number.isFinite).length;
  const margin=predictHgb(bundle.margin,raw);
  const total=Math.max(0,predictHgb(bundle.total,raw));
  const homePoints=Math.max(0,(total+margin)/2), awayPoints=Math.max(0,(total-margin)/2);
  const homeWinProb=marginToWinProb(margin,total);
  return {
    prediction:{homePoints,awayPoints,margin,total,homeWinProb,awayWinProb:1-homeWinProb,tieProb:0,model:'gq_cavm_db'},
    coverage:availableFeatures/raw.length,availableFeatures,totalFeatures:raw.length,
    version:bundle.version,trainedSample:bundle.trainingSample,evaluationSeasons:bundle.evaluationSeasons,
  };
}
