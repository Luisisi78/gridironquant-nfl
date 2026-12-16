/**
 * Impacto de lesiones con peso real.
 *
 * Antes esto siempre daba 0: el valor del jugador dependía de
 * snap/target/carry share (nunca se cargaban desde ESPN) y del EPA
 * ofensivo del equipo (siempre 0 porque ESPN no lo publica). Además el
 * estado nunca llegaba (ver injuryStatus.ts). Resultado: un OUT no
 * cambiaba ni la predicción ni las proyecciones.
 *
 * Ahora:
 *  1. Disponibilidad esperada por estado (OUT 0, Doubtful 0.25,
 *     Questionable 0.75): las proyecciones se ponderan por ella.
 *  2. El volumen perdido de un jugador de habilidad se redistribuye
 *     entre compañeros disponibles de la misma posición (80% se
 *     recupera; el resto se pierde), subiendo sus proyecciones.
 *  3. El equipo pierde puntos esperados netos por cada baja relevante,
 *     con valores por posición declarados como supuesto (el roster de
 *     ESPN no trae stats por jugador, así que no hay uso real que
 *     medir; si algún día llegan stats, el valor escala con el uso).
 *     El QB NO se penaliza aquí: su ausencia ya entra por el ridge del
 *     total (modo replacement) y por el ajuste de QB en el margen.
 *     Contarlo también aquí sería doble conteo.
 */

import { PlayerInfo } from '../types';
import { availability } from './injuryStatus';

export interface InjuryImpact {
  teamId: string;
  totalPointsDelta: number; // negativo = peor
  affectedPlayers: { id: string; name: string; position: string; status: string; delta: number }[];
  redistribution: { id: string; name: string; delta: number }[];
  /** Multiplicador de volumen por jugador (redistribución), id -> factor. */
  volumeMultipliers: Record<string, number>;
  notes: string[];
}

/**
 * Puntos esperados netos que pierde el equipo cuando falta un jugador
 * relevante de cada posición (ya neto del reemplazo). Supuesto
 * declarado, no calibrado en backtest: órdenes de magnitud de la
 * literatura de valor posicional (un WR1 vale ~1 punto de spread).
 */
const POSITION_POINTS: Record<PlayerInfo['position'], number> = {
  QB: 0, // ver nota de doble conteo arriba
  WR: 0.9,
  RB: 0.7,
  TE: 0.6,
  DEF: 0.5,
  OTHER: 0.4, // línea ofensiva, etc.
  K: 0.3,
};

/** Volumen base por partido (unidades arbitrarias) para redistribuir. */
const POSITION_VOLUME: Partial<Record<PlayerInfo['position'], number>> = {
  RB: 17, WR: 8, TE: 6,
};

/** Fracción del volumen perdido que absorben los compañeros. */
const RECOVERY = 0.8;
/** Tope del ajuste total por equipo, para no disparar la predicción. */
const MAX_TEAM_DELTA = -4;

function baselineVolume(p: PlayerInfo): number {
  const s = p.stats;
  const fromStats =
    (s.targets ?? 0) + (s.rushAttempts ?? 0) + (s.receptions ?? 0);
  if (fromStats > 0) return fromStats / 17;
  return POSITION_VOLUME[p.position] ?? 0;
}

export function evaluateInjuryImpact(
  players: PlayerInfo[],
  teamId: string,
  _teamOffensiveEpa = 0
): InjuryImpact {
  const notes: string[] = [];
  const affected: InjuryImpact['affectedPlayers'] = [];
  const redistribution: InjuryImpact['redistribution'] = [];
  const volumeMultipliers: Record<string, number> = {};

  const team = players.filter((p) => p.teamId === teamId);
  const limited = team.filter((p) => availability(p.status) < 1);

  let total = 0;

  for (const p of limited) {
    const lost = 1 - availability(p.status);
    const delta = -POSITION_POINTS[p.position] * lost;
    total += delta;
    affected.push({
      id: p.id, name: p.name, position: p.position, status: p.status, delta,
    });

    // Redistribución de volumen (solo posiciones de habilidad).
    const base = baselineVolume(p);
    if (base <= 0) continue;
    const teammates = team.filter(
      (t) => t.id !== p.id && t.position === p.position && availability(t.status) > 0
    );
    if (teammates.length === 0) {
      notes.push(`Sin reemplazo disponible para ${p.name} (${p.position}).`);
      continue;
    }
    const weights = teammates.map((t) => Math.max(baselineVolume(t), 0.5));
    const wSum = weights.reduce((a, b) => a + b, 0);
    const lostVolume = base * lost * RECOVERY;
    teammates.forEach((t, i) => {
      const gain = lostVolume * (weights[i] / wSum);
      const tBase = Math.max(baselineVolume(t), 0.5);
      const mult = Math.min(2.5, (volumeMultipliers[t.id] ?? 1) + gain / tBase);
      volumeMultipliers[t.id] = mult;
      redistribution.push({ id: t.id, name: t.name, delta: gain });
    });
  }

  if (total < MAX_TEAM_DELTA) {
    notes.push(`Ajuste de lesiones acotado a ${MAX_TEAM_DELTA} puntos.`);
    total = MAX_TEAM_DELTA;
  }
  if (limited.length === 0) notes.push('Sin bajas relevantes.');

  return {
    teamId, totalPointsDelta: total,
    affectedPlayers: affected, redistribution, volumeMultipliers, notes,
  };
}
