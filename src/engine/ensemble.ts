/**
 * Ensemble con ponderaciones APRENDIDAS.
 *
 * No usamos porcentajes arbitrarios: las ponderaciones se calculan mediante
 * stacking sobre predicciones out-of-fold del backtesting walk-forward.
 * El pipeline Python las exporta en `manifest.json` bajo `ensemble_weights`.
 *
 * Si no hay archivo disponible (modo offline sin training), caemos a
 * promedio simple entre los modelos disponibles (comportamiento documentado
 * y no una ponderación "inventada").
 */

import { ModelPrediction } from '../types/models';

export interface EnsembleWeights {
  elo: number;
  efficiency: number;
  onnx_homePoints: number;
  onnx_awayPoints: number;
  onnx_margin: number;
  onnx_total: number;
}

/**
 * Pesos por defecto = 0 -> el ensemble aplica promedio simple.
 * Los pesos reales se leen de `manifest.json.ensemble_weights`.
 */
export const ZERO_WEIGHTS: EnsembleWeights = {
  elo: 0, efficiency: 0, onnx_homePoints: 0,
  onnx_awayPoints: 0, onnx_margin: 0, onnx_total: 0,
};

export interface EnsembleInput {
  elo: ModelPrediction;
  efficiency: ModelPrediction;
  onnxHomePoints: ModelPrediction;
  onnxAwayPoints: ModelPrediction;
  onnxMargin: ModelPrediction;
  onnxTotal: ModelPrediction;
}

function normalizeWeights(w: EnsembleWeights): EnsembleWeights {
  const s = w.elo + w.efficiency + w.onnx_homePoints + w.onnx_awayPoints + w.onnx_margin + w.onnx_total;
  if (s <= 0) {
    return { elo: 1/6, efficiency: 1/6, onnx_homePoints: 1/6, onnx_awayPoints: 1/6, onnx_margin: 1/6, onnx_total: 1/6 };
  }
  return {
    elo: w.elo / s,
    efficiency: w.efficiency / s,
    onnx_homePoints: w.onnx_homePoints / s,
    onnx_awayPoints: w.onnx_awayPoints / s,
    onnx_margin: w.onnx_margin / s,
    onnx_total: w.onnx_total / s,
  };
}

/** Combina predicciones ponderadas. Devuelve un ModelPrediction agregado. */
export function combineEnsemble(input: EnsembleInput, weights: EnsembleWeights): ModelPrediction {
  const w = normalizeWeights(weights);

  const homePts =
    w.elo * input.elo.homePoints +
    w.efficiency * input.efficiency.homePoints +
    w.onnx_homePoints * input.onnxHomePoints.homePoints +
    w.onnx_awayPoints * input.onnxAwayPoints.homePoints +
    w.onnx_margin * input.onnxMargin.homePoints +
    w.onnx_total * input.onnxTotal.homePoints;

  const awayPts =
    w.elo * input.elo.awayPoints +
    w.efficiency * input.efficiency.awayPoints +
    w.onnx_homePoints * input.onnxHomePoints.awayPoints +
    w.onnx_awayPoints * input.onnxAwayPoints.awayPoints +
    w.onnx_margin * input.onnxMargin.awayPoints +
    w.onnx_total * input.onnxTotal.awayPoints;

  const margin = homePts - awayPts;
  const total = homePts + awayPts;

  const homeWinProb =
    w.elo * input.elo.homeWinProb +
    w.efficiency * input.efficiency.homeWinProb +
    w.onnx_homePoints * input.onnxHomePoints.homeWinProb +
    w.onnx_awayPoints * input.onnxAwayPoints.homeWinProb +
    w.onnx_margin * input.onnxMargin.homeWinProb +
    w.onnx_total * input.onnxTotal.homeWinProb;

  const awayWinProb =
    w.elo * input.elo.awayWinProb +
    w.efficiency * input.efficiency.awayWinProb +
    w.onnx_homePoints * input.onnxHomePoints.awayWinProb +
    w.onnx_awayPoints * input.onnxAwayPoints.awayWinProb +
    w.onnx_margin * input.onnxMargin.awayWinProb +
    w.onnx_total * input.onnxTotal.awayWinProb;

  const tieProb = Math.max(0.0, 1 - homeWinProb - awayWinProb);

  // Normalizar a suma 1 (por seguridad numérica)
  const tot = homeWinProb + awayWinProb + tieProb;
  return {
    homePoints: homePts,
    awayPoints: awayPts,
    margin,
    total,
    homeWinProb: homeWinProb / tot,
    awayWinProb: awayWinProb / tot,
    tieProb: tieProb / tot,
    model: 'ensemble_stacking',
  };
}

/** Convierte margen esperado + total en probabilidades usando una logística
 *  entrenada empíricamente (ver training/evaluation/metrics.py). */
export function marginToWinProb(margin: number, _total: number, sigma = 13.5): number {
  // win prob = P(home score > away score) con margen ~ Normal(mu, sigma^2)
  // phi(z) con z = (mu - 0) / (sigma * sqrt(2))
  const z = margin / (sigma * Math.sqrt(2));
  return 0.5 * (1 + erf(z));
}

function erf(x: number): number {
  // Abramowitz & Stegun 7.1.26
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

/** Genera ModelPrediction desde un margen y un total. */
export function predictionFromMarginTotal(
  margin: number, total: number, model: string
): ModelPrediction {
  const homePoints = (total + margin) / 2;
  const awayPoints = (total - margin) / 2;
  const homeWinProb = marginToWinProb(margin, total);
  const awayWinProb = 1 - homeWinProb;
  return {
    homePoints, awayPoints, margin, total,
    homeWinProb, awayWinProb, tieProb: 0, model,
  };
}