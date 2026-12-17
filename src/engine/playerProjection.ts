/**
 * Proyección individual con distribuciones apropiadas:
 *  - Yardas (aéreas, terrestres, recepción): Gamma (no negativa, sesgada)
 *  - Recepciones / acarreos: Binomial Negativa (sobredispersión)
 *  - Touchdowns: Poisson (eventos raros)
 *
 * Parámetros se estiman de la media y varianza empíricas del jugador
 * en la temporada (con shrinkage hacia la media de su posición).
 *
 * Percentiles 10/25/50/75/90 se obtienen por muestreo con semilla fija.
 */

import { PlayerInfo } from '../types';
import { PlayerProjection } from '../types/models';

const POSITION_PRIOR = {
  QB: { passYards: 250, rushYards: 20, passTds: 1.6 },
  RB: { rushYards: 60, recYards: 20, tds: 0.6, carries: 14, receptions: 3 },
  WR: { recYards: 60, receptions: 4.2, tds: 0.4 },
  TE: { recYards: 40, receptions: 3.2, tds: 0.3 },
  OTHER: { recYards: 10, receptions: 1, tds: 0.1 },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gammaSample(shape: number, scale: number, rand: () => number): number {
  // Marsaglia-Tsang
  if (shape < 1) return gammaSample(shape + 1, scale, rand) * Math.pow(rand(), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  let x = 0, v = 0, u = 0;
  do {
    do {
      x = normalBoxMuller(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    u = rand();
  } while (u > 1 - 0.0331 * x * x * x * x && Math.log(u) > 0.5 * x * x + d * (1 - v + Math.log(v)));
  return d * v * scale;
}

function normalBoxMuller(rand: () => number): number {
  let u = 0, v = 0, s = 0;
  do {
    u = rand() * 2 - 1; v = rand() * 2 - 1;
    s = u * u + v * v;
  } while (s >= 1 || s === 0);
  return u * Math.sqrt(-2 * Math.log(s) / s);
}

function poissonSample(lambda: number, rand: () => number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rand(); } while (p > L);
  return k - 1;
}

function negBinSample(mean: number, variance: number, rand: () => number): number {
  if (mean <= 0) return 0;
  if (variance <= mean) return poissonSample(mean, rand);
  const r = (mean * mean) / (variance - mean);
  const p = r / (r + mean);
  // Gamma-Poisson mixture
  const lambda = gammaSample(r, (1 - p) / p, rand);
  return poissonSample(lambda, rand);
}

function summarize(samples: Float64Array): { p10: number; p25: number; p50: number; p75: number; p90: number } {
  samples.sort();
  const q = (p: number) => samples[Math.floor(p * (samples.length - 1))];
  return { p10: q(0.10), p25: q(0.25), p50: q(0.50), p75: q(0.75), p90: q(0.90) };
}

const NSIM = 5000;

export interface PlayerProjectionInput {
  player: PlayerInfo;
  teamTotalPoints: number;      // proyectado del equipo
  opponentDefPassEpa: number;   // ajuste defensivo
  opponentDefRushEpa: number;
  seed: number;
  /** Volumen extra por redistribución de bajas (1 = normal). */
  volumeMultiplier?: number;
  /** Probabilidad esperada de jugar (OUT 0, Doubtful .25, Questionable .75). */
  availability?: number;
}

export function projectPlayer(input: PlayerProjectionInput): PlayerProjection {
  const { player, seed } = input;
  const rand = mulberry32(seed ^ hashStr(player.id));
  const pos = player.position;

  const target = player.targetShare ?? 0;
  const carry = player.carryShare ?? 0;
  // Peso real de lesiones: OUT no llega aquí (se excluye antes);
  // Doubtful/Questionable se ponderan y el volumen redistribuido suma.
  const vol = (input.volumeMultiplier ?? 1) * (input.availability ?? 1);

  // ---- QB ----
  if (pos === 'QB') {
    const attempts = player.stats.passAttempts ?? 500;
    const games = 17;
    // Sin stats del roster (ESPN no las trae) se usa el prior de posición,
    // igual que RB/WR/TE; antes QB quedaba en 0 yardas y 0 TD.
    const hasStats = player.stats.passYards !== undefined || player.stats.yardsPerAttempt !== undefined;
    const ypa = player.stats.yardsPerAttempt ?? (player.stats.passYards ?? 0) / Math.max(1, attempts);
    const meanYards = (hasStats ? (attempts / games) * ypa : POSITION_PRIOR.QB.passYards)
      * (input.teamTotalPoints / 22) * 0.9 * vol;
    const meanTds = (player.stats.passTds !== undefined
      ? (attempts / games) * (player.stats.passTds / Math.max(1, attempts))
      : POSITION_PRIOR.QB.passTds) * (input.teamTotalPoints / 22) * vol;

    const yd = new Float64Array(NSIM);
    for (let i = 0; i < NSIM; i++) {
      const lambda = Math.max(0, meanYards * (0.85 + 0.3 * rand()));
      yd[i] = gammaSample(8, lambda / 8, rand);
    }
    const rushYd = new Float64Array(NSIM);
    const rushMean = (player.stats.rushYards ? (player.stats.rushYards / games) : 15) * vol;
    for (let i = 0; i < NSIM; i++) rushYd[i] = gammaSample(3, rushMean / 3, rand);

    const tdSamples = new Float64Array(NSIM);
    for (let i = 0; i < NSIM; i++) tdSamples[i] = poissonSample(meanTds, rand);

    const thresholds: Record<string, number> = {
      '200+ yardas': countAbove(yd, 200) / NSIM,
      '250+ yardas': countAbove(yd, 250) / NSIM,
      '300+ yardas': countAbove(yd, 300) / NSIM,
      '2+ TD': countAbove(tdSamples, 2 - 1e-9) / NSIM,
    };

    return {
      playerId: player.id, name: player.name, position: pos, teamId: player.teamId,
      passYards: summarize(yd),
      rushYards: summarize(rushYd),
      touchdowns: meanTds,
      tdProb: countAbove(tdSamples, 0.5) / NSIM,
      thresholds,
    };
  }

  // ---- RB / WR / TE ----
  const prior = POSITION_PRIOR[pos as keyof typeof POSITION_PRIOR] ?? POSITION_PRIOR.OTHER;

  if (pos === 'RB') {
    const p = prior as typeof POSITION_PRIOR.RB;
    const carriesMean = (player.stats.rushAttempts ?? p.carries * 17) / 17 * (1 + carry * 0.2) * vol;
    const rushMean = ((player.stats.rushYards ?? p.rushYards * 17) / 17) * (input.teamTotalPoints / 22) * vol;
    const recMean = ((player.stats.recYards ?? p.recYards * 17) / 17) * (input.teamTotalPoints / 22) * vol;
    const recMeanCount = (player.stats.receptions ?? p.receptions * 17) / 17 * vol;

    const rushYd = new Float64Array(NSIM);
    const carries = new Float64Array(NSIM);
    const recYd = new Float64Array(NSIM);
    const recs = new Float64Array(NSIM);
    const tds = new Float64Array(NSIM);
    const tdMean = (player.stats.rushTds !== undefined || player.stats.recTds !== undefined
      ? ((player.stats.rushTds ?? 0) + (player.stats.recTds ?? 0)) / 17
      : p.tds) * (input.teamTotalPoints / 22) * vol;

    for (let i = 0; i < NSIM; i++) {
      carries[i] = negBinSample(carriesMean, carriesMean * 1.4, rand);
      rushYd[i] = gammaSample(3, Math.max(0.1, rushMean / 3), rand);
      recs[i] = negBinSample(recMeanCount, recMeanCount * 1.5, rand);
      recYd[i] = gammaSample(3, Math.max(0.1, recMean / 3), rand);
      tds[i] = poissonSample(tdMean, rand);
    }

    return {
      playerId: player.id, name: player.name, position: pos, teamId: player.teamId,
      rushYards: summarize(rushYd),
      recYards: summarize(recYd),
      carries: summarize(carries),
      receptions: summarize(recs),
      touchdowns: tdMean,
      tdProb: countAbove(tds, 0.5) / NSIM,
      thresholds: {
        '50+ yardas terrestres': countAbove(rushYd, 50) / NSIM,
        '100+ yardas terrestres': countAbove(rushYd, 100) / NSIM,
        'TD': countAbove(tds, 0.5) / NSIM,
      },
    };
  }

  // WR / TE
  const p = (prior as typeof POSITION_PRIOR.WR);
  const recYardsMean = ((player.stats.recYards ?? p.recYards * 17) / 17) *
    (input.teamTotalPoints / 22) * (1 + target * 0.15) * vol;
  const recCountMean = (player.stats.receptions ?? p.receptions * 17) / 17 * vol;
  const tdMean = (player.stats.recTds !== undefined ? player.stats.recTds / 17 : p.tds)
    * (input.teamTotalPoints / 22) * vol;

  const recYd = new Float64Array(NSIM);
  const recs = new Float64Array(NSIM);
  const tds = new Float64Array(NSIM);

  for (let i = 0; i < NSIM; i++) {
    recs[i] = negBinSample(recCountMean, recCountMean * 1.5, rand);
    recYd[i] = gammaSample(3, Math.max(0.1, recYardsMean / 3), rand);
    tds[i] = poissonSample(tdMean, rand);
  }

  return {
    playerId: player.id, name: player.name, position: pos, teamId: player.teamId,
    recYards: summarize(recYd),
    receptions: summarize(recs),
    touchdowns: tdMean,
    tdProb: countAbove(tds, 0.5) / NSIM,
    thresholds: {
      '50+ yardas': countAbove(recYd, 50) / NSIM,
      '100+ yardas': countAbove(recYd, 100) / NSIM,
      'TD': countAbove(tds, 0.5) / NSIM,
    },
  };
}

function countAbove(arr: Float64Array, threshold: number): number {
  let c = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i] >= threshold) c++;
  return c;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}