import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock de ONNX Runtime Web que reproduce el comportamiento real del runtime
// WASM: session.run() no es reentrante y un segundo run() simultáneo sobre
// la misma sesión lanza "Error: Session already started".
const createCalls: string[] = [];

vi.mock('onnxruntime-web', () => {
  class Tensor {
    constructor(
      public type: string,
      public data: Float32Array,
      public dims: number[],
    ) {}
  }
  const InferenceSession = {
    create: vi.fn(async (path: string) => {
      createCalls.push(path);
      await new Promise((r) => setTimeout(r, 5));
      let running = false;
      return {
        run: async (feeds: Record<string, Tensor>) => {
          if (running) throw new Error('Session already started');
          running = true;
          try {
            await new Promise((r) => setTimeout(r, 10));
            const input = Object.values(feeds)[0];
            const sum = Array.from(input.data).reduce((a, b) => a + b, 0);
            return { variable: { data: new Float32Array([sum]) } };
          } finally {
            running = false;
          }
        },
        release: async () => undefined,
      };
    }),
  };
  return { Tensor, InferenceSession, env: { wasm: { numThreads: 0 } } };
});

import { runAllModels, runModel, disposeOnnxSessions } from '../src/engine/onnxRunner';

const spec = (file: string) => ({
  file,
  inputName: 'float_input',
  outputName: 'variable',
  features: ['diff_elo', 'diff_L4_ppg'],
});

beforeEach(() => {
  createCalls.length = 0;
  disposeOnnxSessions();
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({
      version: 'test-v1',
      trainedAt: '2026-12-16T00:00:00Z',
      models: {
        home_score: spec('home_score.onnx'),
        away_score: spec('away_score.onnx'),
        margin: spec('margin.onnx'),
        total: spec('total.onnx'),
      },
      scaler: { means: {}, stds: {} },
      reliability: {},
    }),
  })));
});

describe('onnxRunner concurrencia', () => {
  it('predicciones concurrentes no lanzan "Session already started"', async () => {
    const features = { diff_elo: 100, diff_L4_ppg: 3 };
    // Cinco análisis simultáneos (reentrar a la pantalla, What-If solapado…):
    // comparten las mismas 4 sesiones.
    const results = await Promise.all(
      Array.from({ length: 5 }, () => runAllModels(features)),
    );
    for (const r of results) {
      expect(r.homePoints).toBeCloseTo(103);
      expect(r.margin).toBeCloseTo(103);
      expect(r.modelVersion).toBe('test-v1');
    }
  });

  it('crea cada sesión una sola vez aunque se pida en paralelo', async () => {
    const features = { diff_elo: 1, diff_L4_ppg: 2 };
    await Promise.all(
      Array.from({ length: 4 }, () => runModel('margin', features)),
    );
    expect(createCalls.filter((p) => p.includes('margin.onnx'))).toHaveLength(1);
  });
});
