/**
 * RIDGE DE PUNTOS — SOLO para el total (integrado 2026-12-16 desde el
 * diseño de Claude, pieza aprobada por el usuario junto con el Elo 538).
 *
 * Modelo: puntos_i,j = mu + hfa·s + ataque_i − defensa_j + qb_i + covariables
 * (2 filas por partido, una por equipo), regresión ridge con decaimiento
 * temporal sobre games.csv de nflverse. Hiperparámetros tuneados en 2021
 * (fuera de la ventana de evaluación): vida media 365 días, λ_equipo = 8,
 * λ_QB = 22, λ_cov = 100.
 *
 * Alcance deliberado: el ridge NO se usa para el margen. Medido walk-forward
 * REG 2022–2024 (n=815), el ensemble Elo+ridge (MAE margen 9.92) no le ganó
 * al Elo 538 solo (9.85); el valor del ridge está en el total: tras la
 * calibración lineal de src/engine/calibration.ts, MAE total 10.41 y sesgo
 * −0.36, vs 11.57 y +3.63 del total anterior del ensemble.
 *
 * Anti-fuga: fitRidge() ignora partidos con gameday >= asOf y partidos sin
 * marcador. Degradación explícita: flags en vez de fallbacks disfrazados;
 * si no hay histórico suficiente devuelve null y el llamador lo reporta.
 */

import { NflverseGame } from '../services/nflverseService';

export interface RidgeHyper {
  halfLifeDays: number;
  lambdaTeam: number;
  lambdaQb: number;
  lambdaCov: number;
}

/** Tuneados en 2021 con rejilla de 27 combinaciones (ver diseño de Claude). */
export const RIDGE_HYPER: RidgeHyper = {
  halfLifeDays: 365, lambdaTeam: 8, lambdaQb: 22, lambdaCov: 100,
};

/** Umbrales de clima (supuestos; el coeficiente se estima, el umbral no). */
const WIND_KNEE_MPH = 10;
const COLD_KNEE_F = 45;
const REST_CLIP_DAYS = 7;

const clamp = (x: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, x));

export interface Covariates { rest: number; wind: number; cold: number; dome: number }
const COV_KEYS: (keyof Covariates)[] = ['rest', 'wind', 'cold', 'dome'];

export function covariates(
  ownRest: number | null,
  oppRest: number | null,
  roof: string | null,
  tempF: number | null,
  windMph: number | null,
): { cov: Covariates; missing: string[] } {
  const missing: string[] = [];
  const r = (roof ?? '').toLowerCase();
  const dome = r === 'dome' || r === 'closed';
  const outdoors = r === 'outdoors' || r === 'open';
  if (!r) missing.push('roof');
  let restV = 0;
  if (ownRest === null || oppRest === null) missing.push('rest');
  else restV = clamp(ownRest - oppRest, -REST_CLIP_DAYS, REST_CLIP_DAYS) / REST_CLIP_DAYS;
  let windV = 0;
  let coldV = 0;
  if (outdoors) {
    if (windMph === null) missing.push('wind');
    else windV = Math.max(0, windMph - WIND_KNEE_MPH) / 10;
    if (tempF === null) missing.push('temp');
    else coldV = Math.max(0, COLD_KNEE_F - tempF) / 10;
  }
  return { cov: { rest: restV, wind: windV, cold: coldV, dome: dome ? 1 : 0 }, missing };
}

export interface RidgeModel {
  asOf: string;
  mu: number;
  hfaHalf: number;
  cov: Covariates;
  off: Map<string, number>;
  /** Puntos EVITADOS vs un rival promedio (positivo = buena defensa). */
  dfn: Map<string, number>;
  qb: Map<string, number>;
  qbStarts: Map<string, number>;
  /** Efecto promedio de QBs con ≤3 aperturas (proxy de reemplazo). n=0 ⇒ sin dato. */
  replacementQb: { value: number; n: number };
  nGames: number;
}

const MS_DAY = 86400000;
const isCompleted = (g: NflverseGame): boolean =>
  g.homeScore !== null && g.awayScore !== null;

export function fitRidge(
  all: NflverseGame[],
  asOf: string,
  hyper: RidgeHyper = RIDGE_HYPER,
): RidgeModel | null {
  const train = all.filter((g) => isCompleted(g) && g.gameday < asOf);
  if (train.length < 100) return null;

  const teams = [...new Set(train.flatMap((g) => [g.homeTeam, g.awayTeam]))].sort();
  const qbs = [...new Set(
    train.flatMap((g) => [g.homeQbId, g.awayQbId]).filter((x): x is string => !!x),
  )].sort();
  const T = teams.length;
  const Q = qbs.length;
  const tIdx = new Map(teams.map((t, i) => [t, i]));
  const qIdx = new Map(qbs.map((q, i) => [q, i]));
  const C0 = 2;
  const OFF0 = C0 + COV_KEYS.length;
  const DFN0 = OFF0 + T;
  const QB0 = DFN0 + T;
  const p = QB0 + Q;

  const A = new Float64Array(p * p);
  const rhs = new Float64Array(p);
  const asOfMs = Date.parse(asOf);
  const qbStarts = new Map<string, number>();

  for (const g of train) {
    const w = Math.pow(0.5, (asOfMs - Date.parse(g.gameday)) / MS_DAY / hyper.halfLifeDays);
    const sides = [
      { off: g.homeTeam, def: g.awayTeam, qb: g.homeQbId, y: g.homeScore!, s: g.neutral ? 0 : 1, own: g.homeRest, opp: g.awayRest },
      { off: g.awayTeam, def: g.homeTeam, qb: g.awayQbId, y: g.awayScore!, s: g.neutral ? 0 : -1, own: g.awayRest, opp: g.homeRest },
    ];
    for (const sd of sides) {
      const { cov } = covariates(sd.own, sd.opp, g.roof, g.tempF, g.windMph);
      const idx = [0, 1, ...COV_KEYS.map((_, i) => C0 + i), OFF0 + tIdx.get(sd.off)!, DFN0 + tIdx.get(sd.def)!];
      const val = [1, sd.s, ...COV_KEYS.map((k) => cov[k]), 1, -1];
      if (sd.qb && qIdx.has(sd.qb)) {
        idx.push(QB0 + qIdx.get(sd.qb)!);
        val.push(1);
        qbStarts.set(sd.qb, (qbStarts.get(sd.qb) ?? 0) + 1);
      }
      for (let a = 0; a < idx.length; a++) {
        rhs[idx[a]] += w * val[a] * sd.y;
        for (let b = 0; b < idx.length; b++) A[idx[a] * p + idx[b]] += w * val[a] * val[b];
      }
    }
  }

  A[0] += 1e-6;
  A[p + 1] += 1e-6;
  for (let i = 0; i < COV_KEYS.length; i++) A[(C0 + i) * p + (C0 + i)] += hyper.lambdaCov;
  for (let i = 0; i < 2 * T; i++) A[(OFF0 + i) * p + (OFF0 + i)] += hyper.lambdaTeam;
  for (let i = 0; i < Q; i++) A[(QB0 + i) * p + (QB0 + i)] += hyper.lambdaQb;

  let th: Float64Array;
  try {
    th = solveSPD(A, rhs, p);
  } catch {
    return null;
  }

  const off = new Map(teams.map((t, i) => [t, th[OFF0 + i]]));
  const dfn = new Map(teams.map((t, i) => [t, th[DFN0 + i]]));
  const qb = new Map(qbs.map((q, i) => [q, th[QB0 + i]]));
  const lowStart = qbs.filter((q) => (qbStarts.get(q) ?? 0) <= 3);
  const repl = lowStart.length
    ? lowStart.reduce((s, q) => s + qb.get(q)!, 0) / lowStart.length
    : 0;

  return {
    asOf,
    mu: th[0],
    hfaHalf: th[1],
    cov: { rest: th[C0], wind: th[C0 + 1], cold: th[C0 + 2], dome: th[C0 + 3] },
    off, dfn, qb, qbStarts,
    replacementQb: { value: repl, n: lowStart.length },
    nGames: train.length,
  };
}

export interface QbPlan {
  id: string | null;
  /**
   * known: se espera a ese QB (último titular conocido).
   * replacement: titular fuera ⇒ efecto promedio de QBs con pocas aperturas.
   * unknown: sin información ⇒ efecto 0 (prior), y se reporta.
   */
  mode: 'known' | 'replacement' | 'unknown';
}

/**
 * Titular probable sin inventar: último QB que abrió para el equipo según
 * games.csv. Si su nombre aparece en la lista de bajas, modo 'replacement'.
 */
export function inferProbableQb(
  games: NflverseGame[],
  team: string,
  beforeDate: string,
  outNames: string[] = [],
): QbPlan {
  const past = games
    .filter((g) => isCompleted(g) && g.gameday < beforeDate &&
      (g.homeTeam === team || g.awayTeam === team))
    .sort((a, b) => a.gameday.localeCompare(b.gameday));
  for (let i = past.length - 1; i >= 0; i--) {
    const g = past[i];
    const id = g.homeTeam === team ? g.homeQbId : g.awayQbId;
    const name = g.homeTeam === team ? g.homeQbName : g.awayQbName;
    if (!id) continue;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
    if (name && outNames.some((n) => norm(n) === norm(name))) {
      return { id, mode: 'replacement' };
    }
    return { id, mode: 'known' };
  }
  return { id: null, mode: 'unknown' };
}

export interface RidgeTotalInput {
  home: string;
  away: string;
  neutral: boolean;
  homeQb: QbPlan;
  awayQb: QbPlan;
  homeRest: number | null;
  awayRest: number | null;
  roof: string | null;
  tempF: number | null;
  windMph: number | null;
}

export interface RidgeTotalPrediction {
  homePts: number;
  awayPts: number;
  /** Total crudo del ridge, SIN calibrar. Calibrar con applyTotalCalibration. */
  total: number;
  flags: string[];
}

function qbEffect(m: RidgeModel, plan: QbPlan, flags: string[], label: string): number {
  if (plan.mode === 'replacement') {
    if (m.replacementQb.n === 0) flags.push(`qb_replacement_no_data:${label}`);
    return m.replacementQb.value;
  }
  if (plan.mode === 'unknown' || !plan.id) {
    flags.push(`qb_unknown:${label}`);
    return 0;
  }
  const v = m.qb.get(plan.id);
  if (v === undefined) {
    flags.push(`qb_unseen:${label}`);
    return 0;
  }
  if ((m.qbStarts.get(plan.id) ?? 0) < 4) flags.push(`qb_few_starts:${label}`);
  return v;
}

export function ridgePredictTotal(m: RidgeModel, q: RidgeTotalInput): RidgeTotalPrediction {
  const flags: string[] = [];
  const side = (
    team: string, opp: string, qb: QbPlan,
    own: number | null, oppRest: number | null, s: number, label: string,
  ) => {
    const o = m.off.get(team);
    const d = m.dfn.get(opp);
    if (o === undefined) flags.push(`team_unseen:${team}`);
    if (d === undefined) flags.push(`team_unseen:${opp}`);
    const { cov, missing } = covariates(own, oppRest, q.roof, q.tempF, q.windMph);
    for (const x of missing) flags.push(`cov_missing:${x}`);
    const covDot = COV_KEYS.reduce((acc, k) => acc + m.cov[k] * cov[k], 0);
    return m.mu + m.hfaHalf * s * (q.neutral ? 0 : 1) +
      (o ?? 0) - (d ?? 0) + qbEffect(m, qb, flags, label) + covDot;
  };
  const homePts = side(q.home, q.away, q.homeQb, q.homeRest, q.awayRest, 1, 'home');
  const awayPts = side(q.away, q.home, q.awayQb, q.awayRest, q.homeRest, -1, 'away');
  return { homePts, awayPts, total: homePts + awayPts, flags: [...new Set(flags)] };
}

/** Cholesky para sistemas simétricos definidos positivos (del math.ts de Claude). */
function solveSPD(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (sum <= 1e-12) throw new Error(`solveSPD: matriz no definida positiva en fila ${i}`);
        L[i * n + i] = Math.sqrt(sum);
      } else {
        L[i * n + j] = sum / L[j * n + j];
      }
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}
