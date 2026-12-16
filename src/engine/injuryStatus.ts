/**
 * Parseo del endpoint de lesiones de ESPN.
 *
 * Verificado contra la respuesta real (2026-12-16): `athlete` NO trae
 * campo `id` (0 de 800 registros); el id numérico solo aparece en
 * `athlete.links[].href` (.../player/_/id/4431452/...) y en
 * `athlete.headshot.href` (.../players/full/4431452.png). El código
 * anterior leía `athlete.id`, así que el mapa de estados quedaba vacío
 * y todos los jugadores figuraban ACTIVE: un OUT no cambiaba nada.
 *
 * Estados reales observados: Active, Questionable, Doubtful, Out,
 * Injured Reserve, Suspension. IR y Suspension = fuera (OUT).
 */
import { PlayerInfo } from '../types';

export type InjuryStatus = PlayerInfo['status'];

export function mapInjuryStatus(s?: string): InjuryStatus {
  const up = (s ?? '').toUpperCase();
  if (
    up.includes('OUT') ||
    up.includes('INJURED RESERVE') ||
    up.includes('IR') && up.includes('RESERVE') ||
    up.includes('SUSPEN') ||
    up.includes('PUP') ||
    up.includes('NON-FOOTBALL')
  ) return 'OUT';
  if (up.includes('DOUBT')) return 'DOUBTFUL';
  if (up.includes('QUEST') || up.includes('DAY')) return 'QUESTIONABLE';
  return 'ACTIVE';
}

/** Id numérico del atleta desde id directo, links o headshot. */
export function extractAthleteId(athlete: any): string | null {
  if (athlete?.id) return String(athlete.id);
  for (const link of athlete?.links ?? []) {
    const m = String(link?.href ?? '').match(/\/id\/(\d+)\b/) ??
      String(link?.href ?? '').match(/[?&]a:(\d+)\b/) ??
      String(link?.href ?? '').match(/~a:(\d+)\b/);
    if (m) return m[1];
  }
  const head = athlete?.headshot?.href ?? athlete?.headshot;
  const m = String(head ?? '').match(/\/(\d+)\.png/);
  return m ? m[1] : null;
}

export interface ParsedInjuries {
  statusByPlayerId: Map<string, InjuryStatus>;
  /** Registros leídos y cuántos se pudieron cruzar por id. */
  total: number;
  matched: number;
}

/** Cruza el payload crudo de /injuries a un mapa id -> estado. */
export function parseInjuryStatuses(data: any): ParsedInjuries {
  const statusByPlayerId = new Map<string, InjuryStatus>();
  let total = 0;
  let matched = 0;
  for (const group of data?.injuries ?? []) {
    for (const inj of group?.injuries ?? []) {
      total++;
      const pid = extractAthleteId(inj?.athlete);
      if (!pid) continue;
      matched++;
      const st = mapInjuryStatus(inj?.status);
      // Si un jugador aparece dos veces, gana el estado más grave.
      const prev = statusByPlayerId.get(pid);
      if (!prev || severity(st) > severity(prev)) statusByPlayerId.set(pid, st);
    }
  }
  return { statusByPlayerId, total, matched };
}

function severity(s: InjuryStatus): number {
  return s === 'OUT' ? 3 : s === 'DOUBTFUL' ? 2 : s === 'QUESTIONABLE' ? 1 : 0;
}

/**
 * Probabilidad esperada de jugar (supuesto declarado, no medido en
 * backtest): OUT/IR/Suspensión 0, Doubtful ~25%, Questionable ~75%.
 * Se usa para ponderar proyecciones y ajustes en vez de un todo/nada.
 */
export function availability(status: InjuryStatus): number {
  switch (status) {
    case 'OUT': return 0;
    case 'DOUBTFUL': return 0.25;
    case 'QUESTIONABLE': return 0.75;
    default: return 1;
  }
}
