import { describe, it, expect } from 'vitest';
import { combineEnsemble, marginToWinProb, predictionFromMarginTotal, ZERO_WEIGHTS } from '../src/engine/ensemble';
import { ModelPrediction } from '../src/types/models';

function mkPred(p: Partial<ModelPrediction>): ModelPrediction {
  return {
    homePoints: p.homePoints ?? 24,
    awayPoints: p.awayPoints ?? 20,
    margin: p.margin ?? 4,
    total: p.total ?? 44,
    homeWinProb: p.homeWinProb ?? 0.6,
    awayWinProb: p.awayWinProb ?? 0.4,
    tieProb: p.tieProb ?? 0,
    model: p.model ?? 'test',
  };
}

describe('Ensemble', () => {
  const equalPreds = {
    elo: mkPred({ homePoints: 24, awayPoints: 20, model: 'elo' }),
    efficiency: mkPred({ homePoints: 24, awayPoints: 20, model: 'eff' }),
    onnxHomePoints: mkPred({ homePoints: 24, awayPoints: 20, model: 'oh' }),
    onnxAwayPoints: mkPred({ homePoints: 24, awayPoints: 20, model: 'oa' }),
    onnxMargin: mkPred({ homePoints: 24, awayPoints: 20, model: 'om' }),
    onnxTotal: mkPred({ homePoints: 24, awayPoints: 20, model: 'ot' }),
  };

  it('pesos en cero → promedio simple', () => {
    const out = combineEnsemble(equalPreds, ZERO_WEIGHTS);
    expect(out.homePoints).toBeCloseTo(24, 5);
    expect(out.awayPoints).toBeCloseTo(20, 5);
    expect(out.margin).toBeCloseTo(4, 5);
  });

  it('peso total en un modelo copia sus valores', () => {
    const w = { ...ZERO_WEIGHTS, elo: 1 };
    const out = combineEnsemble(equalPreds, w);
    expect(out.homePoints).toBeCloseTo(24, 5);
    expect(out.margin).toBeCloseTo(4, 5);
  });

  it('las probabilidades suman ~1', () => {
    const out = combineEnsemble(equalPreds, ZERO_WEIGHTS);
    const s = out.homeWinProb + out.awayWinProb + out.tieProb;
    expect(s).toBeCloseTo(1, 3);
  });

  it('marginToWinProb(0) = 0.5', () => {
    expect(marginToWinProb(0, 45)).toBeCloseTo(0.5, 5);
  });

  it('marginToWinProb crece con el margen', () => {
    const p1 = marginToWinProb(3, 45);
    const p2 = marginToWinProb(10, 45);
    expect(p2).toBeGreaterThan(p1);
    expect(p1).toBeGreaterThan(0.5);
  });

  it('predictionFromMarginTotal es consistente', () => {
    const p = predictionFromMarginTotal(7, 48, 'test');
    expect(p.homePoints).toBeCloseTo((48 + 7) / 2, 5);
    expect(p.awayPoints).toBeCloseTo((48 - 7) / 2, 5);
    expect(p.homeWinProb).toBeGreaterThan(0.5);
    expect(p.awayWinProb).toBeLessThan(0.5);
  });
});