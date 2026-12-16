import {
  MatchInfo, PlayerInfo, TeamStats, WeatherData, DataMeta,
} from '../types';
import { PlayerProjection, ModelPrediction, ModelReliability } from '../types/models';
import {
  ManualAdjustments, PredictionReport, SimulationResult, FactorContribution,
} from '../types/prediction';
import {
  fetchTeamStats, fetchTeamRoster, fetchInjuries, extractAthletes,
} from '../services/espnService';
import { fetchWeatherForStadium } from '../services/weatherService';
import { getStadium } from '../services/stadiums';
import { makeMeta, isStale } from '../services/dataQuality';
import { processHistoricalElo, eloToMargin, DEFAULT_ELO_CONFIG } from './elo';
import { netEfficiencyPoints } from './efficiency';
import { runAllModels, loadManifest, OnnxModelManifest } from './onnxRunner';
import { combineEnsemble, predictionFromMarginTotal } from './ensemble';
import { evaluateQbImpact } from './quarterback';
import { evaluateInjuryImpact } from './injuries';
import { weatherMarginDelta, weatherTotalDelta, ZERO_WEATHER_COEFS } from './weather';
import { runMonteCarlo } from './monteCarlo';
import { projectPlayer } from './playerProjection';
import { applyCalibration, CalibrationModel, UNCALIBRATED } from './calibration';
import { fetchNflverseGames } from '../services/nflverseService';

const DEFAULT_SEED = 42;
const N_SIMS = 60000;

export interface PredictionOptions {
  seed?: number;
  nSims?: number;
  manualAdjustments?: ManualAdjustments;
  calibration?: CalibrationModel;
}

export async function predictMatch(
  match: MatchInfo,
  opts: PredictionOptions = {}
): Promise<PredictionReport> {
  const seed = opts.seed ?? DEFAULT_SEED;
  const nSims = opts.nSims ?? N_SIMS;
  const manual = opts.manualAdjustments ?? {};
  const calibration = opts.calibration ?? UNCALIBRATED;

  const stadium = getStadium(match.home.abbreviation);
  const notes: string[] = [];

  const [
    homeStatsRes, awayStatsRes,
    homeRosterRes, awayRosterRes,
    injuriesRes, weatherRes, historicalRes, manifestRes,
  ] = await Promise.allSettled([
    fetchTeamStats(match.home.id),
    fetchTeamStats(match.away.id),
    fetchTeamRoster(match.home.id),
    fetchTeamRoster(match.away.id),
    fetchInjuries(),
    stadium ? fetchWeatherForStadium(stadium, match.date) : Promise.resolve(null),
    fetchNflverseGames(false),
    loadManifest(),
  ]);

  // --- TeamStats reales ---
  const homeStats = parseTeamStats(match.home.id, homeStatsRes, manual.homeStats, notes, 'home');
  const awayStats = parseTeamStats(match.away.id, awayStatsRes, manual.awayStats, notes, 'away');

  // --- Jugadores ---
  const statusByPlayerId = new Map<string, PlayerInfo['status']>();
  if (injuriesRes.status === 'fulfilled') {
    for (const g of injuriesRes.value.data?.injuries ?? []) {
      for (const inj of g.injuries ?? []) {
        const pid = inj.athlete?.id;
        const st = mapInjuryStatus(inj.status);
        if (pid) statusByPlayerId.set(pid, st);
      }
    }
  }
  const homePlayers = applyPlayerManualAdjustments(
    parseRoster(match.home.id, homeRosterRes, statusByPlayerId), manual.homePlayers
  );
  const awayPlayers = applyPlayerManualAdjustments(
    parseRoster(match.away.id, awayRosterRes, statusByPlayerId), manual.awayPlayers
  );

  // --- Clima ---
  let weather: WeatherData;
  if (weatherRes.status === 'fulfilled' && weatherRes.value) {
    weather = { ...weatherRes.value, ...(manual.weather ?? {}) } as WeatherData;
    if (manual.weather) weather.meta = makeMeta('Manual override', 'manual');
  } else {
    weather = {
      temperatureC: 15, windSpeedKph: 0, windGustKph: 0, precipitationMm: 0,
      isDome: stadium?.roof === 'dome',
      meta: makeMeta('Clima no disponible', 'unknown'),
    };
    notes.push('Clima no disponible: se asume 15°C y sin viento (estado unknown).');
  }

  // --- Elo por equipo (por abbr, no por id numérico) ---
  let eloHome = 1500, eloAway = 1500;
  if (historicalRes.status === 'fulfilled' && historicalRes.value.length > 0) {
    const games = historicalRes.value;
    // Fecha aproximada por temporada/semana (evitamos colapsar todas al 1-sep)
    const state = processHistoricalElo(
      games.map((g) => ({
        dateIso: `${g.season}-09-${String(Math.min(28, g.week + 1)).padStart(2, '0')}T00:00:00Z`,
        homeTeam: g.home_team!,
        awayTeam: g.away_team!,
        homeScore: g.team === g.home_team ? g.team_score : g.opponent_score,
        awayScore: g.team === g.home_team ? g.opponent_score : g.team_score,
      }))
    );
    eloHome = state.ratings[match.home.abbreviation.toUpperCase()] ?? 1500;
    eloAway = state.ratings[match.away.abbreviation.toUpperCase()] ?? 1500;
    if (eloHome === 1500 && eloAway === 1500) {
      notes.push('No hay histórico reciente para estos equipos; Elo en 1500.');
    }
  } else {
    notes.push('Histórico nflverse no disponible: Elo base 1500 para ambos.');
  }

  // --- Eficiencia (con EPA reales si están; si no, ppg/papg como proxy) ---
  const effHome = netEfficiencyPoints({ team: homeStats, opponent: awayStats, isHome: true });
  const effAway = netEfficiencyPoints({ team: awayStats, opponent: homeStats, isHome: false });

  // --- QB, lesiones, clima ---
  const qbHome = evaluateQbImpact(homePlayers, manual.qbOverride?.homeQbId);
  const qbAway = evaluateQbImpact(awayPlayers, manual.qbOverride?.awayQbId);
  const injHome = evaluateInjuryImpact(homePlayers, match.home.id, homeStats.epaPerPlay);
  const injAway = evaluateInjuryImpact(awayPlayers, match.away.id, awayStats.epaPerPlay);

  const weatherCoefs = ZERO_WEATHER_COEFS;
  const weatherIn = {
    weather,
    altitudeM: stadium?.altitudeM ?? 0,
    restDaysHome: homeStats.restDays,
    restDaysAway: awayStats.restDays,
  };
  const wTotalDelta = weatherTotalDelta(weatherIn, weatherCoefs);
  const wMarginDelta = weatherMarginDelta(weatherIn, weatherCoefs);

  // --- Predicciones parciales ---
  const eloMargin = eloToMargin(eloHome, eloAway, DEFAULT_ELO_CONFIG.hfa, match.neutralSite);
  const eloTotal = 45;
  const eloPred: ModelPrediction = predictionFromMarginTotal(eloMargin, eloTotal, 'elo');

  // Eficiencia: si no hay EPA, usamos diffs de puntos por partido
  const homePpg = homeStats.gamesPlayed > 0 ? homeStats.pointsFor / homeStats.gamesPlayed : 22;
  const awayPpg = awayStats.gamesPlayed > 0 ? awayStats.pointsFor / awayStats.gamesPlayed : 22;
  const homePapg = homeStats.gamesPlayed > 0 ? homeStats.pointsAgainst / homeStats.gamesPlayed : 22;
  const awayPapg = awayStats.gamesPlayed > 0 ? awayStats.pointsAgainst / awayStats.gamesPlayed : 22;
  const effMargin = effHome - effAway || ((homePpg - homePapg) - (awayPpg - awayPapg)) * 0.8;
  const effTotal = homePpg + awayPpg;
  const effPred: ModelPrediction = predictionFromMarginTotal(effMargin, effTotal, 'efficiency');

  // --- ONNX ---
  let onnxHome = effPred;
  let onnxAway = effPred;
  let onnxMargin = effPred;
  let onnxTotal = effPred;
  let modelVersion = 'offline-fallback';
  let manifest: OnnxModelManifest | null = null;

  if (manifestRes.status === 'fulfilled' && manifestRes.value) {
    manifest = manifestRes.value;
    modelVersion = manifest.version;
    try {
      const features = buildFeatureVector({
        eloHome, eloAway, homeStats, awayStats,
        qbHomeDelta: qbHome.expectedPointsDelta,
        qbAwayDelta: qbAway.expectedPointsDelta,
        injHomeDelta: injHome.totalPointsDelta,
        injAwayDelta: injAway.totalPointsDelta,
        weather, altitudeM: stadium?.altitudeM ?? 0,
        restHome: homeStats.restDays, restAway: awayStats.restDays,
      });
      const out = await runAllModels(features);
      onnxMargin = predictionFromMarginTotal(out.margin, out.total, 'onnx_margin');
      onnxTotal = predictionFromMarginTotal(out.margin, out.total, 'onnx_total');
      onnxHome = predictionFromMarginTotal(
        out.homePoints - out.awayPoints, out.homePoints + out.awayPoints, 'onnx_home'
      );
      onnxAway = onnxHome;
    } catch (e) {
      notes.push(`ONNX no ejecutado (${String(e)}); usando fallback de eficiencia.`);
    }
  } else {
    notes.push('manifest.json no disponible: ONNX en fallback.');
  }

  // --- Ensemble ---
  const ensembleWeights = (manifest as any)?.ensemble_weights ?? {
    elo: 1, efficiency: 1, onnx_homePoints: 1, onnx_awayPoints: 1, onnx_margin: 1, onnx_total: 1,
  };
  const ensembleRaw = combineEnsemble(
    {
      elo: eloPred, efficiency: effPred,
      onnxHomePoints: onnxHome, onnxAwayPoints: onnxAway,
      onnxMargin, onnxTotal,
    },
    ensembleWeights
  );

  // --- Ajustes específicos ---
  const adjMargin =
    qbHome.expectedPointsDelta - qbAway.expectedPointsDelta +
    injHome.totalPointsDelta - injAway.totalPointsDelta + wMarginDelta;
  const adjTotal =
    qbHome.expectedPointsDelta + qbAway.expectedPointsDelta +
    injHome.totalPointsDelta + injAway.totalPointsDelta + wTotalDelta;

  const finalMargin = ensembleRaw.margin + adjMargin;
  const finalTotal = Math.max(20, ensembleRaw.total + adjTotal);

  const finalPred = predictionFromMarginTotal(finalMargin, finalTotal, 'ensemble+adjustments');
  const calHome = applyCalibration(finalPred.homeWinProb, calibration);

  // --- Monte Carlo ---
  const simRaw = runMonteCarlo({
    muMargin: finalMargin, sigmaMargin: 13.5,
    muTotal: finalTotal, sigmaTotal: 10.5,
    rhoMarginTotal: 0.15, nSims, seed,
  });

  const sim: SimulationResult = {
    ...simRaw,
    homeWinProb: calHome.calibrated ? calHome.prob : simRaw.homeWinProb,
    awayWinProb: calHome.calibrated ? 1 - calHome.prob - simRaw.tieProb : simRaw.awayWinProb,
  };

  // --- Proyecciones individuales ---
  const projections: PlayerProjection[] = [];
  const homeTotal = Math.max(14, (finalTotal + finalMargin) / 2);
  const awayTotal = Math.max(14, (finalTotal - finalMargin) / 2);
  for (const p of homePlayers) {
    if (p.status === 'OUT' || p.status === 'DOUBTFUL') continue;
    if (p.position === 'OTHER' || p.position === 'K' || p.position === 'DEF') continue;
    projections.push(projectPlayer({
      player: p, teamTotalPoints: homeTotal,
      opponentDefPassEpa: -awayStats.passEpa,
      opponentDefRushEpa: -awayStats.rushEpa,
      seed: seed ^ 0x11,
    }));
  }
  for (const p of awayPlayers) {
    if (p.status === 'OUT' || p.status === 'DOUBTFUL') continue;
    if (p.position === 'OTHER' || p.position === 'K' || p.position === 'DEF') continue;
    projections.push(projectPlayer({
      player: p, teamTotalPoints: awayTotal,
      opponentDefPassEpa: -homeStats.passEpa,
      opponentDefRushEpa: -homeStats.rushEpa,
      seed: seed ^ 0x22,
    }));
  }

  const factors: FactorContribution[] = buildFactorContributions({
    baseMargin: ensembleRaw.margin, baseTotal: ensembleRaw.total,
    eloMargin, effMargin, qbHome, qbAway, injHome, injAway,
    wMarginDelta, wTotalDelta,
  });

  const reliability: ModelReliability = manifest
    ? { ...manifest.reliability, calibratedOn: manifest.trainedAt, season: manifest.reliability.season }
    : {
        brierScore: NaN, logLoss: NaN, ece: NaN,
        maeHomePoints: NaN, maeAwayPoints: NaN,
        maeMargin: NaN, maeTotal: NaN,
        calibratedOn: 'n/a', sampleSize: 0, season: 'n/a',
      };

  const dataQuality = {
    home: isStale(homeStats.meta) ? { ...homeStats.meta, status: 'stale' as const } : homeStats.meta,
    away: isStale(awayStats.meta) ? { ...awayStats.meta, status: 'stale' as const } : awayStats.meta,
    weather: weather.meta,
  };

  return {
    match, teamModels: [eloPred, effPred, onnxMargin],
    ensemble: finalPred, simulation: sim, factors,
    playerProjections: projections, reliability, dataQuality,
    generatedAt: new Date().toISOString(), modelVersion, seed,
  };
}

// ============================================================
// Helpers
// ============================================================

function parseTeamStats(
  teamId: string,
  res: PromiseSettledResult<{ data: any; meta: DataMeta }>,
  manualOverride: Partial<TeamStats> | undefined,
  notes: string[],
  label: string
): TeamStats {
  const defaults: TeamStats = {
    teamId, gamesPlayed: 0, pointsFor: 0, pointsAgainst: 0,
    passYards: 0, rushYards: 0, yardsPerPlay: 0,
    epaPerPlay: 0, passEpa: 0, rushEpa: 0,
    successRate: 0.45, explosiveRate: 0.12,
    thirdDownConv: 0.40, redZoneTdRate: 0.55,
    turnovers: 0, sackRate: 0.065, pressureRate: 0.25,
    pacePlaysPerGame: 64, restDays: 7,
    meta: makeMeta('fallback', 'unknown'),
  };
  if (res.status === 'rejected') {
    notes.push(`Stats de ${label} no disponibles; se usan valores neutros.`);
    return manualOverride ? { ...defaults, ...manualOverride, meta: makeMeta('Manual', 'manual') } : defaults;
  }
  const parsed = statsFromFlat(res.value.data, teamId, res.value.meta);
  return manualOverride ? { ...parsed, ...manualOverride, meta: makeMeta('Manual', 'manual') } : parsed;
}

function statsFromFlat(flat: Record<string, number>, teamId: string, meta: DataMeta): TeamStats {
  const get = (...names: string[]): number => {
    for (const n of names) {
      const v = flat[n.toLowerCase()];
      if (Number.isFinite(v)) return v;
    }
    return NaN;
  };
  // gamesPlayed si no viene de ESPN lo inferimos desde la suma W+L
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

  const pointsFor = Number.isFinite(ppg) ? ppg * games : 0;
  const pointsAgainst = Number.isFinite(papg) ? papg * games : 0;
  const passYards = Number.isFinite(passYpg) ? passYpg * games : 0;
  const rushYards = Number.isFinite(rushYpg) ? rushYpg * games : 0;
  const ypp = get('yardsperplay');
  const offenseYpp =
    Number.isFinite(ypp) && ypp > 0
      ? ypp
      : (Number.isFinite(passYpg) && Number.isFinite(rushYpg))
        ? (passYpg + rushYpg) / Math.max(1, Number.isFinite(plays) ? plays : 64)
        : 5.5;

  return {
    teamId,
    gamesPlayed: games,
    pointsFor, pointsAgainst,
    passYards, rushYards,
    yardsPerPlay: offenseYpp,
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

function parseRoster(
  teamId: string,
  res: PromiseSettledResult<{ data: any; meta: DataMeta }>,
  statusByPlayerId: Map<string, PlayerInfo['status']>
): PlayerInfo[] {
  if (res.status === 'rejected') return [];
  const raw = res.value.data;
  const athletes = extractAthletes(raw); // robusto a todas las formas
  const out: PlayerInfo[] = [];
  for (const a of athletes) {
    const id = String(a.id ?? a.athlete?.id ?? '');
    const name = a.fullName ?? a.displayName ?? a.athlete?.fullName ?? '';
    const posAbbr = (a.position?.abbreviation ?? a.athlete?.position?.abbreviation ?? '').toUpperCase();
    if (!id || !name) continue;
    out.push({
      id, name,
      position: mapPosition(posAbbr),
      teamId,
      status: statusByPlayerId.get(id) ?? 'ACTIVE',
      stats: extractPlayerStats(a),
      meta: res.value.meta,
    });
  }
  return out;
}

function extractPlayerStats(a: any): PlayerInfo['stats'] {
  const stats: PlayerInfo['stats'] = {};
  const cats = a?.statistics?.splits?.categories ?? [];
  const get = (n: string): number | undefined => {
    for (const c of cats) for (const s of c.stats ?? []) {
      if (s.name === n) { const v = Number(s.value); return Number.isFinite(v) ? v : undefined; }
    }
    return undefined;
  };
  const att = get('passingAttempts') ?? get('attempts');
  const passY = get('passingYards');
  const passTd = get('passingTouchdowns');
  const ints = get('interceptions');
  const rushA = get('rushingAttempts') ?? get('carries');
  const rushY = get('rushingYards');
  const rushTd = get('rushingTouchdowns');
  const tgt = get('receivingTargets') ?? get('targets');
  const rec = get('receptions');
  const recY = get('receivingYards');
  const recTd = get('receivingTouchdowns');
  if (att !== undefined) stats.passAttempts = att;
  if (passY !== undefined) stats.passYards = passY;
  if (passTd !== undefined) stats.passTds = passTd;
  if (ints !== undefined) stats.interceptions = ints;
  if (rushA !== undefined) stats.rushAttempts = rushA;
  if (rushY !== undefined) stats.rushYards = rushY;
  if (rushTd !== undefined) stats.rushTds = rushTd;
  if (tgt !== undefined) stats.targets = tgt;
  if (rec !== undefined) stats.receptions = rec;
  if (recY !== undefined) stats.recYards = recY;
  if (recTd !== undefined) stats.recTds = recTd;
  return stats;
}

function mapPosition(abbr?: string): PlayerInfo['position'] {
  switch ((abbr ?? '').toUpperCase()) {
    case 'QB': return 'QB';
    case 'RB': case 'HB': case 'FB': return 'RB';
    case 'WR': return 'WR';
    case 'TE': return 'TE';
    case 'K': case 'PK': return 'K';
    case 'DEF': case 'DE': case 'DT': case 'LB': case 'CB': case 'S': return 'DEF';
    default: return 'OTHER';
  }
}

function mapInjuryStatus(s?: string): PlayerInfo['status'] {
  const up = (s ?? '').toUpperCase();
  if (up.includes('OUT')) return 'OUT';
  if (up.includes('DOUBT')) return 'DOUBTFUL';
  if (up.includes('QUEST') || up.includes('DAY')) return 'QUESTIONABLE';
  return 'ACTIVE';
}

function applyPlayerManualAdjustments(players: PlayerInfo[], manual?: PlayerInfo[]): PlayerInfo[] {
  if (!manual || manual.length === 0) return players;
  const map = new Map(players.map((p) => [p.id, p]));
  for (const m of manual) map.set(m.id, { ...m, meta: makeMeta('Manual', 'manual') });
  return [...map.values()];
}

function buildFeatureVector(args: {
  eloHome: number; eloAway: number;
  homeStats: TeamStats; awayStats: TeamStats;
  qbHomeDelta: number; qbAwayDelta: number;
  injHomeDelta: number; injAwayDelta: number;
  weather: WeatherData; altitudeM: number;
  restHome: number; restAway: number;
}): Record<string, number> {
  const a = args;
  const hg = Math.max(1, a.homeStats.gamesPlayed);
  const ag = Math.max(1, a.awayStats.gamesPlayed);
  return {
    elo_diff: a.eloHome - a.eloAway,
    elo_home: a.eloHome, elo_away: a.eloAway,
    home_epa: a.homeStats.epaPerPlay, away_epa: a.awayStats.epaPerPlay,
    home_success: a.homeStats.successRate, away_success: a.awayStats.successRate,
    home_pass_epa: a.homeStats.passEpa, away_pass_epa: a.awayStats.passEpa,
    home_rush_epa: a.homeStats.rushEpa, away_rush_epa: a.awayStats.rushEpa,
    home_ypa: a.homeStats.yardsPerPlay, away_ypa: a.awayStats.yardsPerPlay,
    home_ppg: a.homeStats.pointsFor / hg, away_ppg: a.awayStats.pointsFor / ag,
    home_papg: a.homeStats.pointsAgainst / hg, away_papg: a.awayStats.pointsAgainst / ag,
    home_third_down: a.homeStats.thirdDownConv, away_third_down: a.awayStats.thirdDownConv,
    home_rz: a.homeStats.redZoneTdRate, away_rz: a.awayStats.redZoneTdRate,
    home_sack_rate: a.homeStats.sackRate, away_sack_rate: a.awayStats.sackRate,
    home_rest: a.restHome, away_rest: a.restAway,
    weather_temp: a.weather.temperatureC, weather_wind: a.weather.windSpeedKph,
    weather_gust: a.weather.windGustKph, weather_precip: a.weather.precipitationMm,
    is_dome: a.weather.isDome ? 1 : 0, altitude: a.altitudeM,
    qb_home_delta: a.qbHomeDelta, qb_away_delta: a.qbAwayDelta,
    injury_home_delta: a.injHomeDelta, injury_away_delta: a.injAwayDelta,
  };
}

function buildFactorContributions(args: {
  baseMargin: number; baseTotal: number;
  eloMargin: number; effMargin: number;
  qbHome: ReturnType<typeof evaluateQbImpact>;
  qbAway: ReturnType<typeof evaluateQbImpact>;
  injHome: ReturnType<typeof evaluateInjuryImpact>;
  injAway: ReturnType<typeof evaluateInjuryImpact>;
  wMarginDelta: number; wTotalDelta: number;
}): FactorContribution[] {
  const a = args;
  const base = a.baseMargin;
  return [
    { factor: 'Elo', delta: a.eloMargin - base, target: 'margin' },
    { factor: 'Eficiencia', delta: a.effMargin - base, target: 'margin' },
    { factor: 'QB local', delta: a.qbHome.expectedPointsDelta, target: 'margin' },
    { factor: 'QB visitante', delta: -a.qbAway.expectedPointsDelta, target: 'margin' },
    { factor: 'Lesiones local', delta: a.injHome.totalPointsDelta, target: 'margin' },
    { factor: 'Lesiones visitante', delta: -a.injAway.totalPointsDelta, target: 'margin' },
    { factor: 'Localía/descanso/clima (margen)', delta: a.wMarginDelta, target: 'margin' },
    { factor: 'Clima (total)', delta: a.wTotalDelta, target: 'total' },
  ];
}