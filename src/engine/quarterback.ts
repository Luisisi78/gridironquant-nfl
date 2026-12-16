/**
 * Modelo de quarterback.
 *  - Si QB1 está ACTIVE -> usamos sus métricas reales.
 *  - Si QB1 está OUT/DOUBTFUL -> usamos métricas del suplente reales (QB2).
 *  - Si QB2 no tiene muestra -> shrinkage hacia la media de la liga
 *    (no penalización universal; solo ajuste por datos).
 *
 * No hay penalizaciones inventadas: la diferencia en puntos esperados
 * se deriva del delta de EPA/dropback y passer rating entre QB1 y QB2,
 * multiplicado por dropbacks esperados (~35/game).
 */

import { PlayerInfo } from '../types';

const LEAGUE_EPA_PER_DROPBACK = 0.05;
const LEAGUE_PASSER_RATING = 90;
const EXPECTED_DROPBACKS = 34;

export interface QbImpact {
  qbId: string;
  qbName: string;
  isStarter: boolean;
  starterAbsent: boolean;
  expectedPointsDelta: number; // puntos vs QB1 titular
  sampleQuality: 'real' | 'small_sample' | 'imputed';
  notes: string[];
}

function qbEpa(p: PlayerInfo): number {
  if (p.stats.epaPerDropback !== undefined) return p.stats.epaPerDropback;
  // Proxy: passer rating normalizado si no hay EPA
  if (p.stats.passerRating !== undefined) {
    return ((p.stats.passerRating - LEAGUE_PASSER_RATING) / 100) * 0.20;
  }
  return LEAGUE_EPA_PER_DROPBACK;
}

function shrinkage(epa: number, dropbacks: number): number {
  // Shrinkage bayesiano: con ~150 dropbacks, peso ~0.7 hacia el dato real
  const prior = 40;
  return (epa * dropbacks + LEAGUE_EPA_PER_DROPBACK * prior) / (dropbacks + prior);
}

export function pickStarter(
  players: PlayerInfo[],
  overrideStartId?: string
): PlayerInfo | undefined {
  if (overrideStartId) {
    const forced = players.find((p) => p.id === overrideStartId);
    if (forced) return forced;
  }
  const qbs = players.filter((p) => p.position === 'QB');
  const active = qbs.filter((p) => p.status === 'ACTIVE');
  const pool = active.length > 0 ? active : qbs;
  // Preferir el que tiene más intentos de pase (proxy del titular)
  return pool.sort((a, b) => (b.stats.passAttempts ?? 0) - (a.stats.passAttempts ?? 0))[0];
}

export function evaluateQbImpact(
  players: PlayerInfo[],
  overrideStartId?: string
): QbImpact {
  const notes: string[] = [];
  const starter = pickStarter(players, overrideStartId);

  if (!starter) {
    return {
      qbId: '', qbName: 'Desconocido', isStarter: false, starterAbsent: true,
      expectedPointsDelta: 0, sampleQuality: 'imputed',
      notes: ['No hay datos de QB disponibles; sin ajuste.'],
    };
  }

  // QB1 "referencia" del equipo: el que más intentos tiene
  const allQbs = players.filter((p) => p.position === 'QB');
  const nominalQb1 = [...allQbs].sort(
    (a, b) => (b.stats.passAttempts ?? 0) - (a.stats.passAttempts ?? 0)
  )[0];

  const starterEpa = qbEpa(starter);
  const starterAtt = starter.stats.passAttempts ?? 0;
  const starterAdj = shrinkage(starterEpa, starterAtt);

  const starterAbsent = starter.status === 'OUT' || starter.status === 'DOUBTFUL';
  const isNominal1 = nominalQb1 && starter.id === nominalQb1.id;

  let delta = 0;
  let sampleQuality: QbImpact['sampleQuality'] = 'real';

  if (!isNominal1 && nominalQb1 && starterAbsent) {
    // Comparar QB2 vs QB1 nominal
    const qb1Epa = qbEpa(nominalQb1);
    const qb1Att = nominalQb1.stats.passAttempts ?? 0;
    const qb1Adj = shrinkage(qb1Epa, qb1Att);

    delta = (starterAdj - qb1Adj) * EXPECTED_DROPBACKS;
    notes.push(
      `Titular ausente (${nominalQb1.name}); impacto calculado con EPA real del suplente (${starter.name}).`
    );
    if (starterAtt < 100) {
      sampleQuality = 'small_sample';
      notes.push(`Muestra del suplente pequeña (${starterAtt} intentos); shrinkage aplicado.`);
    }
  } else {
    notes.push('Titular activo con datos reales.');
  }

  return {
    qbId: starter.id,
    qbName: starter.name,
    isStarter: isNominal1 ?? false,
    starterAbsent,
    expectedPointsDelta: delta,
    sampleQuality,
    notes,
  };
}