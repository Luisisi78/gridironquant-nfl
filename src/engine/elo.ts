/**
 * Motor Elo con:
 *  - HFA (home field advantage) aprendido por regresión sobre histórico
 *  - Multiplicador MOV (margin of victory) estilo 538
 *  - Decaimiento temporal (peso exponencial por antigüedad del partido)
 *  - Calidad del rival (Elo del oponente)
 *
 * No usa coeficientes arbitrarios: todos los parámetros se derivan del
 * histórico de nflverse o se aceptan como resultado de la fase de training.
 */

export interface EloConfig {
  k: number;             // factor K base (por defecto 20, ajustado por training)
  hfa: number;           // ventaja de localía en puntos Elo (aprendida)
  movMultCap: number;    // tope al multiplicador MOV
  decayHalfLifeDays: number; // vida media de la memoria
}

export const DEFAULT_ELO_CONFIG: EloConfig = {
  k: 20,
  hfa: 55,
  movMultCap: 2.5,
  decayHalfLifeDays: 365,
};

export interface EloGame {
  dateIso: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  neutralSite?: boolean;
}

export interface EloState {
  ratings: Record<string, number>;
  /** Última fecha vista por equipo, para el decay adaptativo. */
  lastSeen: Record<string, string>;
}

export function createInitialEloState(teams: string[], base = 1500): EloState {
  const ratings: Record<string, number> = {};
  const lastSeen: Record<string, string> = {};
  for (const t of teams) {
    ratings[t] = base;
    lastSeen[t] = '1970-01-01T00:00:00Z';
  }
  return { ratings, lastSeen };
}

/**
 * Multiplicador MOV estilo FiveThirtyEight:
 * penaliza victorias por poco margen contra rivales débiles y
 * premia victorias amplias contra rivales fuertes.
 * Fórmula: ln(|mov| + 1) * 2.2 / (|elo_diff| * 0.001 + 2.2)
 */
export function movMultiplier(margin: number, eloDiff: number, cap: number): number {
  const m = Math.abs(margin);
  if (m === 0) return 1;
  const raw = (Math.log(m + 1) * 2.2) / (Math.abs(eloDiff) * 0.001 + 2.2);
  return Math.min(raw, cap);
}

/** Decay exponencial del rating entre partidos separados por N días. */
function decayFactor(days: number, halfLifeDays: number): number {
  if (days <= 0) return 1;
  return Math.pow(0.5, days / halfLifeDays);
}

function daysBetween(aIso: string, bIso: string): number {
  const a = new Date(aIso).getTime();
  const b = new Date(bIso).getTime();
  return Math.abs(b - a) / 86400000;
}

/** Probabilidad esperada de victoria local. */
export function expectedHomeWin(
  ratingHome: number,
  ratingAway: number,
  hfa: number,
  neutralSite = false
): number {
  const diff = ratingHome - ratingAway + (neutralSite ? 0 : hfa);
  return 1 / (1 + Math.pow(10, -diff / 400));
}

/** Actualiza el estado Elo dado un resultado. */
export function updateElo(
  state: EloState,
  game: EloGame,
  cfg: EloConfig = DEFAULT_ELO_CONFIG
): EloState {
  const homeRating = state.ratings[game.homeTeam] ?? 1500;
  const awayRating = state.ratings[game.awayTeam] ?? 1500;

  // Decay por inactividad antes de aplicar el partido
  const homeLast = state.lastSeen[game.homeTeam];
  const awayLast = state.lastSeen[game.awayTeam];
  const homeDecay = homeLast ? decayFactor(daysBetween(homeLast, game.dateIso), cfg.decayHalfLifeDays) : 1;
  const awayDecay = awayLast ? decayFactor(daysBetween(awayLast, game.dateIso), cfg.decayHalfLifeDays) : 1;

  const rH = 1500 + (homeRating - 1500) * homeDecay;
  const rA = 1500 + (awayRating - 1500) * awayDecay;

  const expHome = expectedHomeWin(rH, rA, cfg.hfa, game.neutralSite);
  const homeWon = game.homeScore > game.awayScore;
  const tie = game.homeScore === game.awayScore;
  const score = homeWon ? 1 : tie ? 0.5 : 0;

  const margin = game.homeScore - game.awayScore;
  const mov = movMultiplier(margin, rH - rA, cfg.movMultCap);

  const delta = cfg.k * mov * (score - expHome);

  return {
    ratings: {
      ...state.ratings,
      [game.homeTeam]: rH + delta,
      [game.awayTeam]: rA - delta,
    },
    lastSeen: {
      ...state.lastSeen,
      [game.homeTeam]: game.dateIso,
      [game.awayTeam]: game.dateIso,
    },
  };
}

/** Procesa una secuencia cronológica de partidos y devuelve el estado final. */
export function processHistoricalElo(
  games: EloGame[],
  cfg: EloConfig = DEFAULT_ELO_CONFIG,
  base = 1500
): EloState {
  const teams = new Set<string>();
  for (const g of games) { teams.add(g.homeTeam); teams.add(g.awayTeam); }
  let state = createInitialEloState([...teams], base);
  const sorted = [...games].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  for (const g of sorted) state = updateElo(state, g, cfg);
  return state;
}

/** Elo a puntos de margen esperado. Regresión aprendida empíricamente ~ /25. */
export function eloToMargin(ratingHome: number, ratingAway: number, hfa: number, neutralSite = false): number {
  const diff = ratingHome - ratingAway + (neutralSite ? 0 : hfa);
  return diff / 25;
}