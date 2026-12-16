/**
 * Ejecuta modelos ONNX locales con ONNX Runtime Web.
 * Los modelos se sirven desde `public/models/` (empaquetados en el APK).
 *
 * Convención: cada modelo espera un tensor float32 [1, N_FEATURES] y
 * devuelve un tensor float32 [1, N_OUTPUTS].
 *
 * Los nombres de entrada/salida se leen del `manifest.json` exportado por
 * `training/export/export_onnx.py`.
 */

import * as ort from 'onnxruntime-web';

// El WebView de Capacitor no expone SharedArrayBuffer, así que el runtime
// WASM debe correr con un solo hilo o la sesión no carga en Android.
ort.env.wasm.numThreads = 1;

export interface OnnxModelManifest {
  version: string;
  trainedAt: string;
  models: {
    homePoints: { file: string; inputName: string; outputName: string; features: string[] };
    awayPoints: { file: string; inputName: string; outputName: string; features: string[] };
    margin:     { file: string; inputName: string; outputName: string; features: string[] };
    total:      { file: string; inputName: string; outputName: string; features: string[] };
  };
  scaler: {
    means: Record<string, number>;
    stds: Record<string, number>;
  };
  reliability: {
    brierScore: number;
    logLoss: number;
    ece: number;
    maeHomePoints: number;
    maeAwayPoints: number;
    maeMargin: number;
    maeTotal: number;
    sampleSize: number;
    season: string;
    calibration?: {
      method: string;
      platt: { a: number; b: number };
    };
  };
}

let cachedManifest: OnnxModelManifest | null = null;
const sessions = new Map<string, ort.InferenceSession>();

export async function loadManifest(): Promise<OnnxModelManifest | null> {
  if (cachedManifest) return cachedManifest;
  try {
    const res = await fetch('/models/manifest.json');
    if (!res.ok) return null;
    cachedManifest = (await res.json()) as OnnxModelManifest;
    return cachedManifest;
  } catch {
    return null;
  }
}

async function getSession(modelFile: string): Promise<ort.InferenceSession> {
  const existing = sessions.get(modelFile);
  if (existing) return existing;
  const session = await ort.InferenceSession.create(`/models/${modelFile}`, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  sessions.set(modelFile, session);
  return session;
}

/** Estandariza un vector de features con el scaler del manifest. */
export function standardize(
  values: Record<string, number>,
  featureNames: string[],
  scaler: OnnxModelManifest['scaler']
): Float32Array {
  const arr = new Float32Array(featureNames.length);
  for (let i = 0; i < featureNames.length; i++) {
    const name = featureNames[i];
    const v = values[name] ?? 0;
    const m = scaler.means[name] ?? 0;
    const s = scaler.stds[name] ?? 1;
    arr[i] = (v - m) / (s === 0 ? 1 : s);
  }
  return arr;
}

export interface OnnxPredictionResult {
  value: number;
  modelVersion: string;
}

export async function runModel(
  key: 'homePoints' | 'awayPoints' | 'margin' | 'total',
  features: Record<string, number>
): Promise<OnnxPredictionResult> {
  const manifest = await loadManifest();
  if (!manifest) throw new Error('manifest.json no disponible');
  // El pipeline Python exporta home_score/away_score; el código usa
  // homePoints/awayPoints. Aceptamos ambas claves.
  const manifestKey = key === 'homePoints' ? 'home_score'
    : key === 'awayPoints' ? 'away_score' : key;
  const spec = (manifest.models as Record<string, any>)[manifestKey]
    ?? (manifest.models as Record<string, any>)[key];
  if (!spec) throw new Error(`Modelo ${key} no está en manifest.json`);
  const session = await getSession(spec.file);
  // Los pipelines de sklearn ya traen su StandardScaler dentro del ONNX
  // (y XGBoost/LightGBM se entrenaron con valores crudos), así que se
  // alimentan los valores crudos. Estandarizar aquí sería doble escala.
  const input = new Float32Array(spec.features.map((name: string) => features[name] ?? 0));

  const tensor = new ort.Tensor('float32', input, [1, input.length]);
  const feeds: Record<string, ort.Tensor> = { [spec.inputName]: tensor };
  const output = await session.run(feeds);
  const out = output[spec.outputName];
  const data = out.data as Float32Array;
  return { value: data[0], modelVersion: manifest.version };
}

export async function runAllModels(
  features: Record<string, number>
): Promise<{
  homePoints: number;
  awayPoints: number;
  margin: number;
  total: number;
  modelVersion: string;
}> {
  const [homePoints, awayPoints, margin, total] = await Promise.all([
    runModel('homePoints', features),
    runModel('awayPoints', features),
    runModel('margin', features),
    runModel('total', features),
  ]);
  return {
    homePoints: homePoints.value,
    awayPoints: awayPoints.value,
    margin: margin.value,
    total: total.value,
    modelVersion: homePoints.modelVersion,
  };
}

/** Limpia sesiones ONNX cacheadas (útil en tests o cambios de versión). */
export function disposeOnnxSessions(): void {
  sessions.clear();
  cachedManifest = null;
}