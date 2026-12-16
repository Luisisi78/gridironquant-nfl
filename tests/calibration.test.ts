import { describe, it, expect } from 'vitest';
import {
  applyCalibration, brierScore, logLoss, expectedCalibrationError,
  UNCALIBRATED, CalibrationModel,
} from '../src/engine/calibration';

describe('Calibration', () => {
  it('sin calibración devuelve la prob original y calibrated=false', () => {
    const r = applyCalibration(0.7, UNCALIBRATED);
    expect(r.prob).toBe(0.7);
    expect(r.calibrated).toBe(false);
  });

  it('Platt identity (a=1, b=0) preserva la probabilidad', () => {
    const m: CalibrationModel = { method: 'platt', platt: { a: 1, b: 0 } };
    const r = applyCalibration(0.65, m);
    expect(r.prob).toBeCloseTo(0.65, 5);
    expect(r.calibrated).toBe(true);
  });

  it('Platt con a>0 empuja probabilidades hacia extremos', () => {
    const m: CalibrationModel = { method: 'platt', platt: { a: 2, b: 0 } };
    expect(applyCalibration(0.7, m).prob).toBeGreaterThan(0.7);
    expect(applyCalibration(0.3, m).prob).toBeLessThan(0.3);
  });

  it('Isotonic interpola linealmente entre knots', () => {
    const m: CalibrationModel = {
      method: 'isotonic',
      isotonic: { x: [0.2, 0.5, 0.8], y: [0.15, 0.45, 0.85] },
    };
    const r = applyCalibration(0.35, m);
    // Interpolación entre (0.2, 0.15) y (0.5, 0.45) en 0.35 → 0.30
    expect(r.prob).toBeCloseTo(0.30, 2);
    expect(r.calibrated).toBe(true);
  });

  it('Isotonic clampa fuera de rango', () => {
    const m: CalibrationModel = {
      method: 'isotonic',
      isotonic: { x: [0.2, 0.8], y: [0.15, 0.85] },
    };
    expect(applyCalibration(0.05, m).prob).toBeCloseTo(0.15, 5);
    expect(applyCalibration(0.95, m).prob).toBeCloseTo(0.85, 5);
  });

  it('brierScore de predicciones perfectas es 0', () => {
    expect(brierScore([1, 0, 1, 0], [1, 0, 1, 0])).toBe(0);
  });

  it('brierScore de predicciones invertidas es 1', () => {
    expect(brierScore([0, 1, 0, 1], [1, 0, 1, 0])).toBe(1);
  });

  it('logLoss de predicciones perfectas es ~0', () => {
    expect(logLoss([0.999999, 0.000001], [1, 0])).toBeLessThan(0.01);
  });

  it('ECE es bajo para un modelo bien calibrado', () => {
    // 1000 predicciones con prob 0.7 → ~700 positivos
    const preds: number[] = [];
    const outs: number[] = [];
    for (let i = 0; i < 1000; i++) {
      preds.push(0.7);
      outs.push(i < 700 ? 1 : 0);
    }
    const ece = expectedCalibrationError(preds, outs, 10);
    expect(ece).toBeLessThan(0.05);
  });

  it('ECE detecta mal calibración', () => {
    // Predice 0.9 pero solo acierta 0.1 → mal calibrado
    const preds = new Array(1000).fill(0.9);
    const outs = new Array(1000).fill(0).map((_, i) => (i < 100 ? 1 : 0));
    const ece = expectedCalibrationError(preds, outs, 10);
    expect(ece).toBeGreaterThan(0.5);
  });
});