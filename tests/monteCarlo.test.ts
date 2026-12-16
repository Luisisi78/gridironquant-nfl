import { describe, it, expect } from 'vitest';
import { runMonteCarlo } from '../src/engine/monteCarlo';

describe('Monte Carlo', () => {
  const baseInput = {
    muMargin: 3,
    sigmaMargin: 13.5,
    muTotal: 45,
    sigmaTotal: 10.5,
    rhoMarginTotal: 0.15,
    nSims: 5000,
    seed: 42,
  };

  it('es determinista con la misma semilla', () => {
    const a = runMonteCarlo(baseInput);
    const b = runMonteCarlo(baseInput);
    expect(a.homeWinProb).toBe(b.homeWinProb);
    expect(a.awayWinProb).toBe(b.awayWinProb);
    expect(a.marginMean).toBe(b.marginMean);
    expect(a.fairTotal).toBe(b.fairTotal);
  });

  it('produce distribuciones diferentes con semillas distintas', () => {
    const a = runMonteCarlo({ ...baseInput, seed: 1 });
    const b = runMonteCarlo({ ...baseInput, seed: 2 });
    expect(a.homeWinProb).not.toBe(b.homeWinProb);
  });

  it('las probabilidades suman ~1', () => {
    const r = runMonteCarlo(baseInput);
    const total = r.homeWinProb + r.awayWinProb + r.tieProb;
    expect(total).toBeCloseTo(1, 3);
  });

  it('probabilidades en [0, 1]', () => {
    const r = runMonteCarlo(baseInput);
    for (const p of [r.homeWinProb, r.awayWinProb, r.tieProb, r.closeGameProb]) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('margen positivo favorece al local', () => {
    const r = runMonteCarlo({ ...baseInput, muMargin: 10, seed: 7 });
    expect(r.homeWinProb).toBeGreaterThan(r.awayWinProb);
    expect(r.fairSpread).toBeLessThan(0); // convención americana: -margen
  });

  it('margen negativo favorece al visitante', () => {
    const r = runMonteCarlo({ ...baseInput, muMargin: -10, seed: 8 });
    expect(r.awayWinProb).toBeGreaterThan(r.homeWinProb);
    expect(r.fairSpread).toBeGreaterThan(0);
  });

  it('percentiles del margen están ordenados', () => {
    const r = runMonteCarlo(baseInput);
    expect(r.marginPercentiles.p10).toBeLessThanOrEqual(r.marginPercentiles.p50);
    expect(r.marginPercentiles.p50).toBeLessThanOrEqual(r.marginPercentiles.p90);
  });

  it('fair total está cerca de muTotal', () => {
    const r = runMonteCarlo({ ...baseInput, nSims: 20000, seed: 11 });
    expect(Math.abs(r.fairTotal - baseInput.muTotal)).toBeLessThan(3);
  });

  it('correlación margen-total funciona (varianza no explota)', () => {
    const r0 = runMonteCarlo({ ...baseInput, rhoMarginTotal: 0, seed: 3 });
    const r1 = runMonteCarlo({ ...baseInput, rhoMarginTotal: 0.6, seed: 3 });
    // Ambas simulaciones son válidas; solo comprobamos que no hay NaN
    expect(Number.isFinite(r0.marginMean)).toBe(true);
    expect(Number.isFinite(r1.marginMean)).toBe(true);
    expect(Number.isFinite(r0.fairTotal)).toBe(true);
    expect(Number.isFinite(r1.fairTotal)).toBe(true);
  });
});