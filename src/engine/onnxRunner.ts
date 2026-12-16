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
let manifestPromise: Promise<OnnxModelManifest | null> | null = null;
// Promesa de creación por archivo: deduplica InferenceSession.create
// concurrentes (antes cada llamada simultánea creaba su propia sesión).
const sessionPromises = new Map<string, Promise<ort.InferenceSession>>();
// Cola de ejecución por archivo. session.run() de ONNX Runtime Web NO es
// reentrante: dos run() simultáneos sobre la misma sesión lanzan
// "Error: Session already started". Como las sesiones se comparten entre
// predicciones (reentrar a la pantalla, What-If mientras corre el análisis
// inicial), cada sesión ejecuta un run() a la vez y el resto espera en cola.
const runQueues = new Map<string, Promise<unknown>>();

export async function loadManifest(): Promise<OnnxModelManifest | null> {
  if (cachedManifest) return cachedManifest;
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const res = await fetch('/models/manifest.json');
        if (!res.ok) return null;
        cachedManifest = (await res.json()) as OnnxModelManifest;
        return cachedManifest;
      } catch {
        return null;
      } finally {
        manifestPromise = null;
      }
    })();
  }
  return manifestPromise;
}

function getSession(modelFile: string): Promise<ort.InferenceSession> {
  let pending = sessionPromises.get(modelFile);
  if (!pending) {
    pending = ort.InferenceSession.create(`/models/${modelFile}`, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    sessionPromises.set(modelFile, pending);
    // Si la creación falla, no cachear el rechazo: el próximo intento reintenta.
    pending.catch(() => {
      if (sessionPromises.get(modelFile) === pending) {
        sessionPromises.delete(modelFile);
      }
    });
  }
  return pending;
}

/** Ejecuta `task` en serie respecto a otras tareas del mismo modelo. */
function enqueueRun<T>(modelFile: string, task: () => Promise<T>): Promise<T> {
  const previous = runQueues.get(modelFile) ?? Promise.resolve();
  const result = previous.then(task, task);
  // La cola nunca debe quedar rechazada para la siguiente tarea.
  runQueues.set(modelFile, result.catch(() => undefined));
  return result;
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
  // Los pipelines de sklearn ya traen su StandardScaler dentro del ONNX
  // (y XGBoost/LightGBM se entrenaron con valores crudos), así que se
  // alimentan los valores crudos. Estandarizar aquí sería doble escala.
  const input = new Float32Array(spec.features.map((name: string) => features[name] ?? 0));

  const runOnce = async (): Promise<number> => {
    const session = await getSession(spec.file);
    const tensor = new ort.Tensor('float32', input, [1, input.length]);
    const feeds: Record<string, ort.Tensor> = { [spec.inputName]: tensor };
    const output = await session.run(feeds);
    const out = output[spec.outputName];
    const data = out.data as Float32Array;
    return data[0];
  };

  // Serializado por sesión: nunca dos run() a la vez sobre el mismo modelo.
  const value = await enqueueRun(spec.file, async () => {
    try {
      return await runOnce();
    } catch (e) {
      // Sesión en mal estado (p. ej. un run anterior interrumpido dejó el
      // runtime marcado como "already started"): se descarta y se reintenta
      // una vez con sesión fresca antes de declarar el fallo.
      if (!/already started/i.test(String(e))) throw e;
      sessionPromises.delete(spec.file);
      return runOnce();
    }
  });
  return { value, modelVersion: manifest.version };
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
  for (const pending of sessionPromises.values()) {
    pending.then((s) => s.release?.()).catch(() => undefined);
  }
  sessionPromises.clear();
  runQueues.clear();
  cachedManifest = null;
  manifestPromise = null;
}