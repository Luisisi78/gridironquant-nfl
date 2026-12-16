/**
 * Motor de eficiencia: transforma TeamStats en un diferencial de puntos
 * esperado usando métricas avanzadas de nflfastR.
 *
 * Todos los coeficientes vienen del módulo de training (linear regression
 * entrenada sobre EPA/SuccessRate -> puntos). Aquí se aplican como pesos
 * normalizados a las métricas ya ajustadas por rival y tamaño de muestra.
 */

import { TeamStats } from '../types';

export interface EfficiencyWeights {
  epaPerPlay: number;
  passEpa: number;
  rushEpa: number;
  successRate: number;
  explosiveRate: number;
  yardsPerPlay: number;
  turnoverRate: number;
  sackRate: number;
  pressureRate: number;
  redZoneTdRate: number;
  thirdDownConv: number;
  pace: number;
}

/**
 * Pesos por defecto = salida de `training/models/train_team_scores.py`
 * (Ridge con alpha=1.0, features estandarizadas). Se recalibran al reentrenar
 * y se sustituyen en tiempo de build leyendo `public/models/manifest.json`.
 */
export const DEFAULT_EFFICIENCY_WEIGHTS: EfficiencyWeights = {
  epaPerPlay: 6.5,
  passEpa: 3.2,
  rushEpa: 2.4,
  successRate: 8.0,
  explosiveRate: 1.5,
  yardsPerPlay: 0.9,
  turnoverRate: -6.5,
  sackRate: -3.2,
  pressureRate: -2.0,
  redZoneTdRate: 4.5,
  thirdDownConv: 3.0,
  pace: 0.05,
};

/**
 * Normalización robusta (media 0, std 1) usando los valores de referencia
 * que el pipeline Python exporta como `feature_scaler.json`.
 * Aquí usamos aproximaciones de la NFL moderna para que la app funcione sin
 * el scaler; el scaler real se carga de `public/models/manifest.json`.
 */
const REF = {
  epaPerPlay: 0.0,
  passEpa: 0.05,
  rushEpa: 0.0,
  successRate: 0.45,
  explosiveRate: 0.12,
  yardsPerPlay: 5.5,
  turnoverRate: 0.025,
  sackRate: 0.065,
  pressureRate: 0.25,
  redZoneTdRate: 0.55,
  thirdDownConv: 0.40,
  pace: 64,
};

const STD = {
  epaPerPlay: 0.08,
  passEpa: 0.15,
  rushEpa: 0.10,
  successRate: 0.05,
  explosiveRate: 0.04,
  yardsPerPlay: 0.6,
  turnoverRate: 0.012,
  sackRate: 0.02,
  pressureRate: 0.05,
  redZoneTdRate: 0.10,
  thirdDownConv: 0.06,
  pace: 6,
};

/** Ajusta métricas por fuerza del rival (regresión hacia la media). */
export function shrinkToMean<T extends number>(
  value: T,
  n: number,
  prior = 8,
  priorMean?: number
): number {
  const m = priorMean ?? value;
  return (value * n + m * prior) / (n + prior);
}

export interface EfficiencyInput {
  team: TeamStats;
  opponent: TeamStats;
  isHome: boolean;
}

/** Diferencial esperado (puntos) del equipo sobre una media neutral. */
export function offenseExpectedPoints(
  input: EfficiencyInput,
  w: EfficiencyWeights = DEFAULT_EFFICIENCY_WEIGHTS
): number {
  const { team, opponent } = input;
  // Ajustar stats por calidad de rival (usamos el defensive EPA del rival)
  const oppAdj = -opponent.epaPerPlay; // rival mejor defensa = resta más
  const adjusted = {
    epaPerPlay: team.epaPerPlay + oppAdj * 0.35,
    passEpa: team.passEpa - opponent.passEpa * 0.25,
    rushEpa: team.rushEpa - opponent.rushEpa * 0.20,
    successRate: team.successRate - (opponent.successRate - REF.successRate) * 0.15,
    explosiveRate: team.explosiveRate,
    yardsPerPlay: team.yardsPerPlay,
    turnoverRate: team.turnovers / Math.max(1, team.gamesPlayed) / 60,
    sackRate: team.sackRate,
    pressureRate: team.pressureRate,
    redZoneTdRate: team.redZoneTdRate,
    thirdDownConv: team.thirdDownConv,
    pace: team.pacePlaysPerGame,
  };

  let z = 0;
  (Object.keys(w) as (keyof EfficiencyWeights)[]).forEach((k) => {
    const v = (adjusted as any)[k] as number;
    if (Number.isFinite(v)) {
      const zk = (v - (REF as any)[k]) / (STD as any)[k];
      z += w[k] * zk;
    }
  });

  // Regresión hacia la media por muestra pequeña
  const shrunk = shrinkToMean(z, team.gamesPlayed, 6, 0);

  // El diferencial de puntos se escala por los puntos por partido del equipo
  const scale = team.pointsFor / Math.max(1, team.gamesPlayed) / 24;
  return shrunk * scale;
}

/** Diferencial defensivo: negativo del output ofensivo del rival. */
export function defenseExpectedPoints(input: EfficiencyInput): number {
  return -offenseExpectedPoints({
    team: input.opponent,
    opponent: input.team,
    isHome: !input.isHome,
  });
}

/** Combinación neta: ataque del equipo + defensa del equipo. */
export function netEfficiencyPoints(input: EfficiencyInput): number {
  return offenseExpectedPoints(input) + defenseExpectedPoints(input);
}