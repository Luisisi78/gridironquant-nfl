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
import { processHistoricalElo, eloToMargin, ratingsForSeason, seasonOfDate, DEFAULT_ELO_CONFIG } from './elo';
import { fitRidge, ridgePredictTotal, inferProbableQb } from './ridgeTotal';
import { netEfficiencyPoints } from './efficiency';
import { computeYardMatchup } from './yardsMatchup';
import { runAllModels, loadManifest, OnnxModelManifest } from './onnxRunner';
import { combineEnsemble, predictionFromMarginTotal } from './ensemble';
import { evaluateQbImpact } from './quarterback';
import { evaluateInjuryImpact } from './injuries';
import { parseInjuryStatuses, availability } from './injuryStatus';
import { weatherMarginDelta, weatherTotalDelta, ZERO_WEATHER_COEFS } from './weather';
import { runMonteCarlo } from './monteCarlo';
import { projectPlayer } from './playerProjection';
import { applyCalibration, applyTotalCalibration, CalibrationModel, UNCALIBRATED } from './calibration';
import { fetchNflverseGameRows, NflverseGame } from '../services/nflverseService';
import { predictCavmDb } from './cavmDb';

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
    fetchNflverseGameRows(false),
    loadManifest(),
  ]);

  // --- TeamStats reales ---
  const homeStats = parseTeamStats(match.home.id, homeStatsRes, manual.homeStats, notes, 'home');
  const awayStats = parseTeamStats(match.away.id, awayStatsRes, manual.awayStats, notes, 'away');

  // --- Jugadores ---
  // ESPN /injuries no trae athlete.id: el id va en links/headshot
  // (ver injuryStatus.ts). Sin esto todos figuraban ACTIVE.
  let statusByPlayerId = new Map<string, PlayerInfo['status']>();
  let injuriesOk = false;
  if (injuriesRes.status === 'fulfilled') {
    const parsed = parseInjuryStatuses(injuriesRes.value.data);
    statusByPlayerId = parsed.statusByPlayerId;
    injuriesOk = parsed.total > 0 && parsed.matched > 0;
    if (parsed.total === 0 || parsed.matched === 0) {
      notes.push('Lesiones: ESPN respondió sin registros cruzables; no se asume que todos juegan, el ajuste queda en 0 por falta de datos.');
    }
  } else {
    notes.push('Lesiones no disponibles (falló ESPN): sin ajuste por bajas; no se asume plantel completo.');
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

  // --- Elo 538 por equipo (por abbr, no por id numérico) ---
  // ESPN usa LAR/WSH; nflverse usa LA/WAS.
  const toNflverseAbbr = (abbr: string) =>
    abbr === 'LAR' ? 'LA' : abbr === 'WSH' ? 'WAS' : abbr;
  const homeAbbr = toNflverseAbbr(match.home.abbreviation.toUpperCase());
  const awayAbbr = toNflverseAbbr(match.away.abbreviation.toUpperCase());
  const matchDay = match.date.slice(0, 10);
  let eloHome = 1500, eloAway = 1500;
  let historyGames: NflverseGame[] = [];
  if (historicalRes.status === 'fulfilled' && historicalRes.value.length > 0) {
    historyGames = historicalRes.value;
    const state = processHistoricalElo(
      historyGames
        .filter((g) => g.homeScore !== null && g.awayScore !== null && g.gameday < matchDay)
        .map((g) => ({
          dateIso: `${g.gameday}T00:00:00Z`,
          homeTeam: g.homeTeam,
          awayTeam: g.awayTeam,
          homeScore: g.homeScore!,
          awayScore: g.awayScore!,
          neutralSite: g.neutral,
        }))
    );
    const ratings = ratingsForSeason(state, seasonOfDate(match.date));
    const seenHome = ratings[homeAbbr] !== undefined;
    const seenAway = ratings[awayAbbr] !== undefined;
    eloHome = ratings[homeAbbr] ?? 1500;
    eloAway = ratings[awayAbbr] ?? 1500;
    if (!seenHome || !seenAway) {
      notes.push('Sin histórico reciente para uno de los equipos; su Elo queda en 1500.');
    }
  } else {
    notes.push('Histórico nflverse no disponible: Elo base 1500 para ambos.');
  }

  // --- Eficiencia (con EPA reales si están; si no, ppg/papg como proxy) ---
  const effHome = netEfficiencyPoints({ team: homeStats, opponent: awayStats, isHome: true });
  const effAway = netEfficiencyPoints({ team: awayStats, opponent: homeStats, isHome: false });

  // --- QB, lesiones, clima ---
  const qbHome = evaluateQbImpact(
    homePlayers, manual.qbOverride?.homeQbId, lastStarterName(historyGames, homeAbbr, matchDay));
  const qbAway = evaluateQbImpact(
    awayPlayers, manual.qbOverride?.awayQbId, lastStarterName(historyGames, awayAbbr, matchDay));
  const injHome = evaluateInjuryImpact(homePlayers, match.home.id, homeStats.epaPerPlay);
  const injAway = evaluateInjuryImpact(awayPlayers, match.away.id, awayStats.epaPerPlay);
  for (const [label, inj, qb] of [
    [match.home.abbreviation, injHome, qbHome],
    [match.away.abbreviation, injAway, qbAway],
  ] as const) {
    const bajas = inj.affectedPlayers
      .map((a) => `${a.name} (${a.position}, ${a.status})`).join(', ');
    if (bajas) {
      notes.push(
        `Bajas ${label}: ${bajas}. Ajuste equipo ${inj.totalPointsDelta.toFixed(2)} pts` +
        (qb.expectedPointsDelta !== 0
          ? `; QB titular fuera: ${qb.expectedPointsDelta.toFixed(2)} pts al margen (el total ya va por ridge replacement).`
          : '.'));
    }
  }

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
  const rawEffMargin = effHome - effAway || ((homePpg - homePapg) - (awayPpg - awayPapg)) * 0.8;
  // La escala de netEfficiencyPoints se dispara con stats reales (llegaba a
  // márgenes de 55): se acota a un rango NFL plausible.
  const effMargin = Math.max(-21, Math.min(21, rawEffMargin));
  const effTotal = Math.max(20, Math.min(80, homePpg + awayPpg));
  const effPred: ModelPrediction = predictionFromMarginTotal(effMargin, effTotal, 'efficiency');

  // --- ONNX ---
  let onnxHome = effPred;
  let onnxAway = effPred;
  let onnxMargin = effPred;
  let onnxTotal = effPred;
  let onnxRan = false;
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
      onnxRan = true;
    } catch (e) {
      notes.push(`ONNX no ejecutado (${String(e)}); usando fallback de eficiencia.`);
    }
  } else {
    notes.push('manifest.json no disponible: ONNX en fallback.');
  }

  // --- Ensemble ---
  const ensembleWeights = { ...((manifest as any)?.ensemble_weights ?? {
    elo: 1, efficiency: 1, onnx_homePoints: 1, onnx_awayPoints: 1, onnx_margin: 1, onnx_total: 1,
  }) };
  if (!onnxRan) {
    // Sin ONNX real, sus pesos se reparten entre los modelos que sí corrieron
    // (antes se rellenaba con la predicción de eficiencia repetida 4 veces).
    ensembleWeights.onnx_homePoints = 0;
    ensembleWeights.onnx_awayPoints = 0;
    ensembleWeights.onnx_margin = 0;
    ensembleWeights.onnx_total = 0;
    notes.push('ONNX excluido del ensemble; predicción solo con Elo/eficiencia.');
  }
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

  // --- Total: ridge de puntos + calibración lineal (Claude, 2026-12-16) ---
  // El ridge ya incluye QB titular, descanso y clima como covariables, así
  // que sobre el total calibrado solo se suma el ajuste de lesiones (que el
  // ridge no ve); sumar también QB/clima sería doble conteo. Si el ridge no
  // se puede ajustar, degradación explícita al total del ensemble.
  let finalTotal: number;
  const ridgeModel = historyGames.length > 0 ? fitRidge(historyGames, matchDay) : null;
  if (ridgeModel) {
    const outNames = (players: PlayerInfo[]) =>
      players.filter((pl) => pl.status === 'OUT').map((pl) => pl.name);
    const scheduled = historyGames.find(
      (g) => g.gameday === matchDay && g.homeTeam === homeAbbr && g.awayTeam === awayAbbr
    );
    const ridge = ridgePredictTotal(ridgeModel, {
      home: homeAbbr,
      away: awayAbbr,
      neutral: match.neutralSite ?? scheduled?.neutral ?? false,
      homeQb: inferProbableQb(historyGames, homeAbbr, matchDay, outNames(homePlayers)),
      awayQb: inferProbableQb(historyGames, awayAbbr, matchDay, outNames(awayPlayers)),
      homeRest: scheduled?.homeRest ?? null,
      awayRest: scheduled?.awayRest ?? null,
      roof: scheduled?.roof ?? (stadium?.roof === 'dome' ? 'dome' : stadium ? 'outdoors' : null),
      // Clima de pronóstico (Open-Meteo vía weather, °C/km/h) a °F/mph.
      tempF: weather.meta.status === 'unknown' ? null : weather.temperatureC * 9 / 5 + 32,
      windMph: weather.meta.status === 'unknown' ? null : weather.windSpeedKph * 0.621371,
    });
    const injuryAdjTotal = injHome.totalPointsDelta + injAway.totalPointsDelta;
    finalTotal = Math.max(20, applyTotalCalibration(ridge.total) + injuryAdjTotal);
    if (ridge.flags.length > 0) {
      notes.push(`Total ridge con degradación: ${ridge.flags.join(', ')}.`);
    }
  } else {
    finalTotal = Math.max(20, ensembleRaw.total + adjTotal);
    notes.push('Ridge del total no disponible (histórico insuficiente); total del ensemble sin calibrar.');
  }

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
  // OUT/IR/Suspensión: fuera de proyecciones y su volumen se redistribuye.
  // Doubtful/Questionable: proyección ponderada por disponibilidad.
  // QB: solo se proyecta el titular probable (o su reemplazo si está fuera).
  const projectTeam = (
    players: PlayerInfo[], inj: typeof injHome, qbId: string,
    teamTotal: number, opp: TeamStats, seedXor: number
  ) => {
    for (const p of players) {
      if (availability(p.status) <= 0) continue;
      if (p.position === 'OTHER' || p.position === 'K' || p.position === 'DEF') continue;
      if (p.position === 'QB' && qbId && p.id !== qbId) continue;
      projections.push(projectPlayer({
        player: p, teamTotalPoints: teamTotal,
        opponentDefPassEpa: -opp.passEpa,
        opponentDefRushEpa: -opp.rushEpa,
        seed: seed ^ seedXor,
        volumeMultiplier: inj.volumeMultipliers[p.id] ?? 1,
        availability: availability(p.status),
      }));
    }
  };
  projectTeam(homePlayers, injHome, qbHome.qbId, homeTotal, awayStats, 0x11);
  projectTeam(awayPlayers, injAway, qbAway.qbId, awayTotal, homeStats, 0x22);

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

  const yardMatchup = computeYardMatchup(homeStats, awayStats);
  if (!yardMatchup) {
    notes.push('Matchup de yardas no disponible: ESPN no dio yardas ofensivas/defensivas por partido para algún equipo.');
  }

  // --- GQ-CAVM-DB: modelo challenger entrenado con la base del usuario ---
  // Se ejecuta en el dispositivo con los árboles exportados del pipeline sklearn.
  // No se mezcla automáticamente en el ensemble: la app no dispone aún de
  // player-game history/snapshots suficientes para cubrir todas las features.
  let cavmModel: ModelPrediction | null = null;
  try {
    const cavm = await predictCavmDb({
      match, home: homeStats, away: awayStats,
      homePlayers, awayPlayers, weather,
      altitudeM: stadium?.altitudeM ?? 0,
    });
    if (cavm) {
      cavmModel = {
        ...cavm.prediction,
        model: `gq_cavm_db · ${(cavm.coverage * 100).toFixed(0)}% features`,
      };
      notes.push(
        `GQ-CAVM-DB ejecutado (${cavm.availableFeatures}/${cavm.totalFeatures} features disponibles; ` +
        `${cavm.trainedSample} partidos de entrenamiento). Se muestra como challenger y no altera ` +
        `el ensemble hasta validar la cobertura y comparar fuera de muestra en el mismo conjunto.`
      );
    }
  } catch (e) {
    notes.push(`GQ-CAVM-DB no disponible: ${String(e)}.`);
  }

  return {
    yardMatchup: yardMatchup ?? undefined,
    match, teamModels: [ ...(onnxRan ? [eloPred, effPred, onnxMargin] : [eloPred, effPred]), ...(cavmModel ? [cavmModel] : []) ],
    ensemble: finalPred, simulation: sim, factors,
    playerProjections: projections, reliability, dataQuality,
    generatedAt: new Date().toISOString(), modelVersion, seed, notes,
    injuries: [
      ...injAway.affectedPlayers.map((a) => ({ teamAbbr: match.away.abbreviation, name: a.name, position: a.position, status: a.status })),
      ...injHome.affectedPlayers.map((a) => ({ teamAbbr: match.home.abbreviation, name: a.name, position: a.position, status: a.status })),
    ],
    injuryAdjHome: injHome.totalPointsDelta,
    injuryAdjAway: injAway.totalPointsDelta,
    injuriesOk,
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
  if (parsed.pointsFor <= 0 && parsed.pointsAgainst <= 0 && !manualOverride) {
    // ESPN respondió pero no traía puntos utilizables: fallback NEUTRO y
    // explícito (meta unknown), no ceros disfrazados de stats reales.
    notes.push(`Stats de ${label} sin puntos utilizables; se usan valores neutros.`);
    return defaults;
  }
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

  // Nombres reales de ESPN /teams/{id}/statistics (verificados 2026-12-16):
  // totalpointspergame, opp_totalpointspergame (results.opponent),
  // totalgiveaways, totaloffensiveplays, thirddownconvpct/redzonetouchdownpct
  // vienen en porcentaje 0-100, no en fracción.
  const ppg = get('totalpointspergame', 'avgpointsfor', 'pointspergame', 'ppg');
  const papg = get('opp_totalpointspergame', 'avgpointsagainst', 'pointsallowedpergame', 'papg');
  const passYpg = get('netpassingyardspergame', 'passingyardspergame', 'passypg');
  const rushYpg = get('rushingyardspergame', 'rushypg');
  // Defensiva: results.opponent aplanado con prefijo opp_ (verificado
  // 2026-12-16: opp_netpassingyardspergame, opp_rushingyardspergame).
  const passAllowedYpg = get('opp_netpassingyardspergame', 'opp_passingyardspergame');
  const rushAllowedYpg = get('opp_rushingyardspergame');
  const thirdRaw = get('thirddownconvpct', 'thirddownefficiency');
  const third = Number.isFinite(thirdRaw) && thirdRaw > 1 ? thirdRaw / 100 : thirdRaw;
  const rzRaw = get('redzonetouchdownpct', 'redzonetd');
  const rz = Number.isFinite(rzRaw) && rzRaw > 1 ? rzRaw / 100 : rzRaw;
  const to = get('totalgiveaways', 'turnovers', 'giveaways');
  const totalPlays = get('totaloffensiveplays');
  const plays = Number.isFinite(totalPlays) && games > 0
    ? totalPlays / games
    : get('playspergame');
  // Sacks permitidos: los sacks defensivos del rival (results.opponent).
  const oppSacks = get('opp_sacks');
  const sack = Number.isFinite(oppSacks) && games > 0 ? oppSacks / games : get('sacksallowedpergame');

  const pointsFor = Number.isFinite(ppg) ? ppg * games : 0;
  const pointsAgainst = Number.isFinite(papg) ? papg * games : 0;
  const passYards = Number.isFinite(passYpg) ? passYpg * games : 0;
  const rushYards = Number.isFinite(rushYpg) ? rushYpg * games : 0;
  const totalYards = get('totalyards');
  const ypp = Number.isFinite(totalYards) && Number.isFinite(totalPlays) && totalPlays > 0
    ? totalYards / totalPlays
    : get('yardsperplay');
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
    passYardsPerGame: Number.isFinite(passYpg) ? passYpg : undefined,
    rushYardsPerGame: Number.isFinite(rushYpg) ? rushYpg : undefined,
    passYardsAllowedPerGame: Number.isFinite(passAllowedYpg) ? passAllowedYpg : undefined,
    rushYardsAllowedPerGame: Number.isFinite(rushAllowedYpg) ? rushAllowedYpg : undefined,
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

function lastStarterName(
  games: NflverseGame[], team: string, beforeDate: string
): string | null {
  const past = games
    .filter((g) => g.homeScore !== null && g.gameday < beforeDate &&
      (g.homeTeam === team || g.awayTeam === team))
    .sort((a, b) => a.gameday.localeCompare(b.gameday));
  for (let i = past.length - 1; i >= 0; i--) {
    const g = past[i];
    const name = g.homeTeam === team ? g.homeQbName : g.awayQbName;
    if (name) return name;
  }
  return null;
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
  // Nombres EXACTOS del manifest (training/preprocessing/features.py).
  // ESPN da promedios de temporada, no de últimas 4 semanas: se usan como
  // proxy de L4_* (documentado; mejor que ceros). EPA/success no vienen de
  // ESPN: diff 0 y el scaler del manifest los centra.
  const homePpg = a.homeStats.pointsFor / hg;
  const awayPpg = a.awayStats.pointsFor / ag;
  const homePapg = a.homeStats.pointsAgainst / hg;
  const awayPapg = a.awayStats.pointsAgainst / ag;
  return {
    diff_elo: a.eloHome - a.eloAway,
    diff_L4_ppg: homePpg - awayPpg,
    diff_L4_papg: homePapg - awayPapg,
    diff_L4_epa_per_play: a.homeStats.epaPerPlay - a.awayStats.epaPerPlay,
    diff_L4_def_epa_per_play: 0,
    diff_L4_pass_epa: a.homeStats.passEpa - a.awayStats.passEpa,
    diff_L4_rush_epa: a.homeStats.rushEpa - a.awayStats.rushEpa,
    diff_L4_success_rate: a.homeStats.successRate - a.awayStats.successRate,
    diff_L4_yards_per_play: a.homeStats.yardsPerPlay - a.awayStats.yardsPerPlay,
    diff_L4_third_down: a.homeStats.thirdDownConv - a.awayStats.thirdDownConv,
    diff_L4_red_zone_td: a.homeStats.redZoneTdRate - a.awayStats.redZoneTdRate,
    diff_L4_turnovers: a.homeStats.turnovers / hg - a.awayStats.turnovers / ag,
    diff_L4_sack_rate: a.homeStats.sackRate - a.awayStats.sackRate,
    diff_L4_pace: a.homeStats.pacePlaysPerGame - a.awayStats.pacePlaysPerGame,
    home_rest_days: a.restHome,
    away_rest_days: a.restAway,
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