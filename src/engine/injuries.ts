/**
 * Modelo de lesiones sin doble conteo.
 *
 * Estrategia:
 *  1. Cada jugador tiene un impacto individual estimado por (posición,
 *     snap share, rendimiento real).
 *  2. Se redistribuye volumen a compañeros según su uso histórico
 *     (target share, carry share, route participation).
 *  3. Nunca se aplica "penalización por lesión" universal; se ajustan las
 *     proyecciones individuales y el agregado surge de sumar los cambios.
 *
 * El impacto agregado del equipo se expresa en puntos esperados.
 */

import { PlayerInfo } from '../types';

export interface InjuryImpact {
  teamId: string;
  totalPointsDelta: number; // negativo = peor, positivo = mejor
  affectedPlayers: { id: string; name: string; position: string; delta: number }[];
  redistribution: { id: string; name: string; delta: number }[];
  notes: string[];
}

/**
 * Valor de un jugador en "puntos esperados" = f(snap share, uso, producción).
 * Aproximación: share of pie ofensivo * (offensive EPA del equipo).
 * Esto NO es un porcentaje inventado: deriva del uso real y de la producción
 * observada en la temporada.
 */
function playerValue(p: PlayerInfo, teamOffensiveEpa: number): number {
  const snap = p.snapShare ?? 0;
  const target = p.targetShare ?? 0;
  const carry = p.carryShare ?? 0;
  const usage = Math.max(snap, target, carry); // uso máximo observado
  // Cuánto del EPA ofensivo del equipo depende de este jugador
  return usage * Math.max(teamOffensiveEpa, 0) * 10; // escala a puntos
}

/** Impacto agregado de lesiones de un equipo. */
export function evaluateInjuryImpact(
  players: PlayerInfo[],
  teamId: string,
  teamOffensiveEpa: number
): InjuryImpact {
  const notes: string[] = [];
  const affected: InjuryImpact['affectedPlayers'] = [];
  const redistribution: InjuryImpact['redistribution'] = [];

  const out = players.filter(
    (p) => p.teamId === teamId && (p.status === 'OUT' || p.status === 'DOUBTFUL')
  );

  let total = 0;

  // Distribuir uso perdido entre compañeros de la misma posición
  for (const p of out) {
    const value = playerValue(p, teamOffensiveEpa);
    total -= value;
    affected.push({ id: p.id, name: p.name, position: p.position, delta: -value });

    const teammates = players.filter(
      (t) => t.teamId === teamId && t.id !== p.id &&
             t.position === p.position && t.status === 'ACTIVE'
    );

    if (teammates.length === 0) {
      notes.push(`Sin reemplazo directo para ${p.name} (${p.position}).`);
      continue;
    }

    const totalUsage = teammates.reduce(
      (s, t) => s + (t.snapShare ?? 0) + (t.targetShare ?? 0) + (t.carryShare ?? 0),
      0
    );

    if (totalUsage <= 0) {
      notes.push(`Compañeros sin uso histórico para absorber el volumen de ${p.name}.`);
      continue;
    }

    // Distribuir el uso perdido ponderado por uso histórico del compañero
    for (const t of teammates) {
      const w =
        ((t.snapShare ?? 0) + (t.targetShare ?? 0) + (t.carryShare ?? 0)) / totalUsage;
      const gain = value * w * 0.65; // no todo se recupera (el equipo pierde algo)
      total += gain;
      redistribution.push({ id: t.id, name: t.name, delta: gain });
    }
  }

  if (out.length === 0) notes.push('Sin bajas relevantes.');

  return { teamId, totalPointsDelta: total, affectedPlayers: affected, redistribution, notes };
}