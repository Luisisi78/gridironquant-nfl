/**
 * Monte Carlo correlacionado.
 *
 * - 50.000 a 100.000 simulaciones por partido.
 * - Semilla configurable (mulberry32) para reproducibilidad.
 * - Modelo bivariado: score_home y score_away NO son independientes.
 *   Usamos cópula gaussiana con correlación ρ (aprendida del backtesting,
 *   típicamente ~0.15) sobre las variables latentes, luego transformación
 *   normal-inversa a scores.
 * - Preserva correlación entre margen y total: Var(margin) y Var(total)
 *   se separan correctamente:
 *       Z1, Z2 ~ N(0, 1) con corr(Z1, Z2) = ρ
 *       margin = μ_m + σ_m * Z1
 *       total  = μ_t + σ_t * Z2
 *   y luego:
 *       home = (total + margin)/2, away = (total - margin)/2
 *   donde corr(margin, total) = ρ.
 */

export interface MonteCarloInput {
  muMargin: number;      // margen esperado home - away
  sigmaMargin: number;   // desviación estándar del margen (aprendida)
  muTotal: number;       // total esperado
  sigmaTotal: number;    // desviación estándar del total
  rhoMarginTotal: number; // correlación margen-total (aprendida, ~0.10-0.20)
  nSims: number;
  seed: number;
  homeSdPlayerUncertainty?: number; // opcional: incertidumbre extra por lesiones
  awaySdPlayerUncertainty?: number;
}

export interface MonteCarloOutput {
  homeWinProb: number;
  awayWinProb: number;
  tieProb: number;
  homeScoreMean: number;
  awayScoreMean: number;
  homeScoreMedian: number;
  awayScoreMedian: number;
  marginMean: number;
  fairSpread: number;
  fairTotal: number;
  closeGameProb: number;
  marginPercentiles: { p10: number; p50: number; p90: number };
  homeScoreDist: number[];
  awayScoreDist: number[];
  seed: number;
  nSims: number;
}

/** PRNG mulberry32 — rápido, determinista, buena calidad. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generador normal estándar Box-Muller a partir de un PRNG uniforme. */
function makeNormal(rand: () => number): () => number {
  let spare: number | null = null;
  return function () {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u = 0, v = 0, s = 0;
    do {
      u = rand() * 2 - 1;
      v = rand() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * mul;
    return u * mul;
  };
}

/** CDF normal estándar (para percentiles por búsqueda binaria). */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const ax = Math.abs(z);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

export function normalPpf(p: number): number {
  // Aproximación Acklam
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pLow = 0.02425, pHigh = 1 - pLow;
  let q: number, r: number;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }
  if (p > pHigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }
  q = p - 0.5; r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

function percentile(sorted: Float64Array, p: number): number {
  const n = sorted.length;
  const idx = Math.max(0, Math.min(n - 1, Math.floor(p * (n - 1))));
  return sorted[idx];
}

export function runMonteCarlo(input: MonteCarloInput): MonteCarloOutput {
  const n = Math.max(1000, Math.min(input.nSims, 100000));
  const rand = mulberry32(input.seed >>> 0);
  const normal = makeNormal(rand);

  const sigmaM = Math.max(0.1, input.sigmaMargin);
  const sigmaT = Math.max(0.1, input.sigmaTotal);
  const rho = Math.max(-0.95, Math.min(0.95, input.rhoMarginTotal));

  // Descomposición de Cholesky de la cópula
  const z1 = () => normal();
  const z2 = () => rho * z1cached + Math.sqrt(1 - rho * rho) * normal();
  let z1cached = 0;

  const margins = new Float64Array(n);
  const totals = new Float64Array(n);
  const homeScores = new Float64Array(n);
  const awayScores = new Float64Array(n);

  let homeWins = 0, awayWins = 0, ties = 0, closeGames = 0;
  let sumHome = 0, sumAway = 0;

  for (let i = 0; i < n; i++) {
    z1cached = z1();
    const zm = z1cached;
    const zt = z2();
    const m = input.muMargin + sigmaM * zm + (input.homeSdPlayerUncertainty ?? 0) * normal();
    const t = input.muTotal + sigmaT * zt + (input.awaySdPlayerUncertainty ?? 0) * normal();

    const h = (t + m) / 2;
    const a = (t - m) / 2;

    // Redondear a enteros (los marcadores NFL son enteros)
    const hI = Math.max(0, Math.round(h));
    const aI = Math.max(0, Math.round(a));

    margins[i] = hI - aI;
    totals[i] = hI + aI;
    homeScores[i] = hI;
    awayScores[i] = aI;

    sumHome += hI; sumAway += aI;
    if (hI > aI) homeWins++;
    else if (aI > hI) awayWins++;
    else ties++;
    if (Math.abs(hI - aI) <= 3) closeGames++;
  }

  margins.sort();
  totals.sort();
  homeScores.sort();
  awayScores.sort();

  const meanMargin = margins.reduce((s, v) => s + v, 0) / n;

  // Fair spread = -margen mediano (convención americana: negativo = favorito home)
  const fairSpread = -percentile(margins, 0.5);
  const fairTotal = percentile(totals, 0.5);

  // Histograma compacto para gráficos (20 bins)
  const homeDist = buildHistogram(homeScores, 20);
  const awayDist = buildHistogram(awayScores, 20);

  return {
    homeWinProb: homeWins / n,
    awayWinProb: awayWins / n,
    tieProb: ties / n,
    homeScoreMean: sumHome / n,
    awayScoreMean: sumAway / n,
    homeScoreMedian: percentile(homeScores, 0.5),
    awayScoreMedian: percentile(awayScores, 0.5),
    marginMean: meanMargin,
    fairSpread,
    fairTotal,
    closeGameProb: closeGames / n,
    marginPercentiles: {
      p10: percentile(margins, 0.10),
      p50: percentile(margins, 0.50),
      p90: percentile(margins, 0.90),
    },
    homeScoreDist: homeDist,
    awayScoreDist: awayDist,
    seed: input.seed,
    nSims: n,
  };
}

function buildHistogram(arr: Float64Array, bins: number): number[] {
  const min = arr[0], max = arr[arr.length - 1];
  const range = Math.max(1, max - min);
  const hist = new Array(bins).fill(0);
  for (let i = 0; i < arr.length; i++) {
    const idx = Math.min(bins - 1, Math.floor(((arr[i] - min) / range) * bins));
    hist[idx]++;
  }
  return hist;
}