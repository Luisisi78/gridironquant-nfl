/**
 * Calibración de probabilidades.
 *
 * Implementa Platt Scaling (regresión logística 1D) e Isotonic Regression.
 * Los parámetros se exportan desde `training/evaluation/calibration.py`
 * y se aplican en runtime para que las probabilidades mostradas sean
 * calibradas, no crudas.
 *
 * Si no hay parámetros de calibración (aún sin entrenar), devuelve la
 * probabilidad original con una marca `uncalibrated: true` para que la UI
 * lo advierta (regla: no presentar probabilidades sin calibrar como fiables).
 */

export interface PlattParams {
  a: number; // pendiente
  b: number; // intercepto
}

export interface IsotonicKnots {
  x: number[];
  y: number[];
}

export interface CalibrationModel {
  method: 'platt' | 'isotonic' | 'none';
  platt?: PlattParams;
  isotonic?: IsotonicKnots;
}

export const UNCALIBRATED: CalibrationModel = { method: 'none' };

export function applyCalibration(prob: number, model: CalibrationModel): { prob: number; calibrated: boolean } {
  if (model.method === 'none') return { prob, calibrated: false };

  if (model.method === 'platt' && model.platt) {
    const { a, b } = model.platt;
    const logit = Math.log(Math.max(1e-9, Math.min(1 - 1e-9, prob)) / Math.max(1e-9, 1 - Math.min(1 - 1e-9, prob)));
    const z = a * logit + b;
    return { prob: 1 / (1 + Math.exp(-z)), calibrated: true };
  }

  if (model.method === 'isotonic' && model.isotonic) {
    const { x, y } = model.isotonic;
    // Interpolación lineal por tramos
    if (prob <= x[0]) return { prob: y[0], calibrated: true };
    if (prob >= x[x.length - 1]) return { prob: y[y.length - 1], calibrated: true };
    for (let i = 1; i < x.length; i++) {
      if (prob <= x[i]) {
        const t = (prob - x[i - 1]) / (x[i] - x[i - 1]);
        return { prob: y[i - 1] + t * (y[i] - y[i - 1]), calibrated: true };
      }
    }
    return { prob, calibrated: false };
  }
  return { prob, calibrated: false };
}

/** Brier score (menor = mejor). */
export function brierScore(preds: number[], outcomes: number[]): number {
  let s = 0;
  for (let i = 0; i < preds.length; i++) s += (preds[i] - outcomes[i]) ** 2;
  return s / preds.length;
}

/** Log loss (menor = mejor). */
export function logLoss(preds: number[], outcomes: number[]): number {
  const eps = 1e-15;
  let s = 0;
  for (let i = 0; i < preds.length; i++) {
    const p = Math.max(eps, Math.min(1 - eps, preds[i]));
    s += -(outcomes[i] * Math.log(p) + (1 - outcomes[i]) * Math.log(1 - p));
  }
  return s / preds.length;
}

/** Expected Calibration Error (ECE) con 10 bins. */
export function expectedCalibrationError(preds: number[], outcomes: number[], nBins = 10): number {
  const n = preds.length;
  const bins: { sumP: number; sumY: number; count: number }[] =
    Array.from({ length: nBins }, () => ({ sumP: 0, sumY: 0, count: 0 }));
  for (let i = 0; i < n; i++) {
    const idx = Math.min(nBins - 1, Math.floor(preds[i] * nBins));
    bins[idx].sumP += preds[i];
    bins[idx].sumY += outcomes[i];
    bins[idx].count++;
  }
  let ece = 0;
  for (const b of bins) {
    if (b.count === 0) continue;
    const avgP = b.sumP / b.count;
    const avgY = b.sumY / b.count;
    ece += (b.count / n) * Math.abs(avgP - avgY);
  }
  return ece;
}
/**
 * Calibración lineal del total: total_final = intercept + slope · total_ridge
 * (diseño de Claude, integrado 2026-12-16). Corrige sesgo y escala del total
 * crudo del ridge (src/engine/ridgeTotal.ts).
 *
 * Coeficientes ajustados sobre predicciones FUERA DE MUESTRA walk-forward
 * (refit semanal del ridge, QB = último titular, REG 2022–2026 hasta el
 * 2026-12-14, n=1295): intercept 6.4116, slope 0.8500. En la ventana de
 * evaluación REG 2022–2024 (n=815) el total calibrado dio MAE 10.41 y sesgo
 * −0.36, vs 11.57 y +3.63 del total anterior del ensemble. Reajustar cuando
 * haya una temporada completa más de predicciones walk-forward.
 */
export const TOTAL_CALIBRATION = {
  intercept: 6.4116,
  slope: 0.85,
  fittedThrough: '2026-12-14',
  nFit: 1295,
} as const;

export function applyTotalCalibration(ridgeTotal: number): number {
  return TOTAL_CALIBRATION.intercept + TOTAL_CALIBRATION.slope * ridgeTotal;
}
