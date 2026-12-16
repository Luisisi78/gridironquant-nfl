/**
 * Motor Elo tipo FiveThirtyEight NFL (parámetros de literatura, integrados
 * 2026-12-16 desde el diseño de Claude tras validación walk-forward:
 * MAE de margen 9.85 en REG 2022–2024, n=815, vs 10.29 del Elo anterior
 * medido en el pipeline de entrenamiento).
 *
 *  - K = 20, ventaja de localía HFA = 48 puntos Elo (≈1.9 pts de marcador).
 *  - Multiplicador de margen de victoria (MOV) 538 con corrección de
 *    autocorrelación: el favorito que gana por mucho sube menos.
 *    mult = ln(|mov| + 1) · 2.2 / (0.001 · diffDelGanador + 2.2),
 *    donde diffDelGanador es el diff pre-partido (con HFA) desde la
 *    perspectiva del ganador.
 *  - Regresión a la media de 1/3 al cambiar de temporada (538).
 *  - Sin decaimiento por inactividad entre partidos: la regresión de
 *    temporada es el único olvido (así fue medido el 9.85).
 */

export interface EloConfig {
  k: number;             // factor K (538 NFL: 20)
  hfa: number;           // ventaja de localía en puntos Elo (538 NFL: 48)
  movMultCap: number;    // tope al multiplicador MOV (538: sin tope)
  /** Regresión a la media entre temporadas (538: 1/3). */
  seasonRegression: number;
  /** @deprecated El Elo 538 no decae entre partidos; se conserva por compatibilidad. */
  decayHalfLifeDays: number;
}

export const DEFAULT_ELO_CONFIG: EloConfig = {
  k: 20,
  hfa: 48,
  movMultCap: Number.POSITIVE_INFINITY,
  seasonRegression: 1 / 3,
  decayHalfLifeDays: Number.POSITIVE_INFINITY,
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
  /** Última fecha vista por equipo. */
  lastSeen: Record<string, string>;
  /** Última temporada procesada (para la regresión entre temporadas). */
  season: number | null;
}

export function createInitialEloState(teams: string[], base = 1500): EloState {
  const ratings: Record<string, number> = {};
  const lastSeen: Record<string, string> = {};
  for (const t of teams) {
    ratings[t] = base;
    lastSeen[t] = '1970-01-01T00:00:00Z';
  }
  return { ratings, lastSeen, season: null };
}

/** Temporada NFL de una fecha: sep–dic = año; ene–feb = año anterior. */
export function seasonOfDate(dateIso: string): number {
  const d = new Date(dateIso);
  const y = d.getUTCFullYear();
  return d.getUTCMonth() >= 2 ? y : y - 1; // meses 0-based: mar=2
}

/**
 * Multiplicador MOV 538. `eloDiff` es el diff pre-partido desde la
 * perspectiva del local, INCLUYENDO la ventaja de localía.
 */
export function movMultiplier(margin: number, eloDiff: number, cap: number): number {
  const m = Math.abs(margin);
  if (m === 0) return 1;
  const winnerDiff = margin > 0 ? eloDiff : -eloDiff;
  const raw = (Math.log(m + 1) * 2.2) / (0.001 * winnerDiff + 2.2);
  return Math.min(raw, cap);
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

/** Regresa todos los ratings hacia 1500 en la fracción indicada. */
export function regressRatings(
  ratings: Record<string, number>,
  fraction: number,
  mean = 1500
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [t, v] of Object.entries(ratings)) out[t] = v + fraction * (mean - v);
  return out;
}

/** Actualiza el estado Elo dado un resultado. */
export function updateElo(
  state: EloState,
  game: EloGame,
  cfg: EloConfig = DEFAULT_ELO_CONFIG
): EloState {
  const gameSeason = seasonOfDate(game.dateIso);
  let ratings = state.ratings;
  if (state.season !== null && gameSeason > state.season) {
    ratings = regressRatings(ratings, cfg.seasonRegression);
  }

  const rH = ratings[game.homeTeam] ?? 1500;
  const rA = ratings[game.awayTeam] ?? 1500;
  const hfa = game.neutralSite ? 0 : cfg.hfa;
  const diff = rH + hfa - rA;
  const expHome = expectedHomeWin(rH, rA, cfg.hfa, game.neutralSite);

  const margin = game.homeScore - game.awayScore;
  const score = margin > 0 ? 1 : margin < 0 ? 0 : 0.5;
  const mov = movMultiplier(margin, diff, cfg.movMultCap);
  const delta = cfg.k * mov * (score - expHome);

  return {
    ratings: {
      ...ratings,
      [game.homeTeam]: rH + delta,
      [game.awayTeam]: rA - delta,
    },
    lastSeen: {
      ...state.lastSeen,
      [game.homeTeam]: game.dateIso,
      [game.awayTeam]: game.dateIso,
    },
    season: state.season === null ? gameSeason : Math.max(state.season, gameSeason),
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

/**
 * Ratings vigentes para un partido futuro: si la temporada del partido es
 * posterior a la última procesada, aplica la regresión 1/3 (538).
 */
export function ratingsForSeason(
  state: EloState,
  season: number,
  cfg: EloConfig = DEFAULT_ELO_CONFIG
): Record<string, number> {
  if (state.season !== null && season > state.season) {
    return regressRatings(state.ratings, cfg.seasonRegression);
  }
  return state.ratings;
}

/** Elo a puntos de margen esperado (538: 25 puntos Elo ≈ 1 punto). */
export function eloToMargin(ratingHome: number, ratingAway: number, hfa: number, neutralSite = false): number {
  const diff = ratingHome - ratingAway + (neutralSite ? 0 : hfa);
  return diff / 25;
}
