/**
 * Matchup de yardas: ofensiva propia vs defensiva rival (ESPN team
 * statistics, campos verificados en vivo 2026-12-16:
 * netPassingYardsPerGame, rushingYardsPerGame y opp_* en results.opponent).
 *
 * SOLO INFORMATIVO. Backtest walk-forward REG 2022–2024 (n=815): agregar
 * yardas esperadas (ridge ataque/defensa pase y tierra) al ridge de puntos
 * dio MAE margen 10.00 y total 10.41, sin mejora sobre la base Elo 538
 * (9.85) + total calibrado (10.41); el modelo yardas→puntos fue peor
 * (10.52 / 10.83). Por eso no entra al motor: se muestra para lectura del
 * matchup, sin mover la predicción.
 *
 * Yardas esperadas = promedio entre lo que produce la ofensiva y lo que
 * permite la defensiva rival. Si falta cualquier campo, devuelve null
 * (degradación explícita, sin rellenar con promedios de liga).
 */
import { TeamStats } from '../types';
import { YardMatchup, YardMatchupSide } from '../types/prediction';

function side(off: TeamStats, def: TeamStats): YardMatchupSide | null {
  const vals = [
    off.passYardsPerGame, off.rushYardsPerGame,
    def.passYardsAllowedPerGame, def.rushYardsAllowedPerGame,
  ];
  if (vals.some((v) => v === undefined || !Number.isFinite(v) || v <= 0)) return null;
  const [offPass, offRush, defPass, defRush] = vals as number[];
  const expectedPassYds = (offPass + defPass) / 2;
  const expectedRushYds = (offRush + defRush) / 2;
  return {
    offPassYpg: offPass, defPassAllowedYpg: defPass, expectedPassYds,
    offRushYpg: offRush, defRushAllowedYpg: defRush, expectedRushYds,
    expectedTotalYds: expectedPassYds + expectedRushYds,
  };
}

export function computeYardMatchup(home: TeamStats, away: TeamStats): YardMatchup | null {
  const h = side(home, away);
  const a = side(away, home);
  if (!h || !a) return null;
  return { home: h, away: a };
}
