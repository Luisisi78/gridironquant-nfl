import { describe, it, expect } from 'vitest';
import {
  createInitialEloState, updateElo, processHistoricalElo,
  expectedHomeWin, movMultiplier, eloToMargin, DEFAULT_ELO_CONFIG,
} from '../src/engine/elo';

describe('Elo engine', () => {
  it('expectedHomeWin devuelve 0.5 con ratings iguales y HFA=0', () => {
    const p = expectedHomeWin(1500, 1500, 0);
    expect(p).toBeCloseTo(0.5, 5);
  });

  it('expectedHomeWin favorece al local con HFA=55 y ratings iguales', () => {
    const p = expectedHomeWin(1500, 1500, 55);
    // (1500 - 1500 + 55)/400 => 55/400 = 0.1375 => 10^0.1375 ≈ 1.372 => 1/2.372 ≈ 0.578
    expect(p).toBeGreaterThan(0.55);
    expect(p).toBeLessThan(0.62);
  });

  it('expectedHomeWin neutraliza HFA en neutralSite', () => {
    const p = expectedHomeWin(1500, 1500, 55, true);
    expect(p).toBeCloseTo(0.5, 5);
  });

  it('movMultiplier crece con el margen', () => {
    const m1 = movMultiplier(3, 0, 2.5);
    const m2 = movMultiplier(21, 0, 2.5);
    expect(m2).toBeGreaterThan(m1);
  });

  it('movMultiplier respeta el cap', () => {
    const m = movMultiplier(100, 0, 2.5);
    expect(m).toBeLessThanOrEqual(2.5);
  });

  it('updateElo sube al ganador y baja al perdedor', () => {
    const state = createInitialEloState(['A', 'B']);
    const next = updateElo(state, {
      dateIso: '2024-09-10T00:00:00Z',
      homeTeam: 'A', awayTeam: 'B',
      homeScore: 27, awayScore: 20,
    });
    expect(next.ratings.A).toBeGreaterThan(1500);
    expect(next.ratings.B).toBeLessThan(1500);
    // Conservación de la suma (delta simétrico)
    expect(next.ratings.A + next.ratings.B).toBeCloseTo(3000, 5);
  });

  it('updateElo empate mueve poco los ratings', () => {
    const state = createInitialEloState(['A', 'B']);
    const next = updateElo(state, {
      dateIso: '2024-09-10T00:00:00Z',
      homeTeam: 'A', awayTeam: 'B',
      homeScore: 20, awayScore: 20,
    });
    // Empate con equipos iguales => delta ligeramente negativo para home
    // por HFA (era favorito y no ganó)
    expect(next.ratings.A).toBeLessThan(1500);
    expect(next.ratings.B).toBeGreaterThan(1500);
  });

  it('processHistoricalElo es determinista y ordena cronológicamente', () => {
    const games = [
      { dateIso: '2024-09-08T00:00:00Z', homeTeam: 'A', awayTeam: 'B', homeScore: 30, awayScore: 10 },
      { dateIso: '2024-09-01T00:00:00Z', homeTeam: 'B', awayTeam: 'C', homeScore: 24, awayScore: 17 },
    ];
    const s1 = processHistoricalElo(games);
    const s2 = processHistoricalElo([...games].reverse());
    expect(s1.ratings).toEqual(s2.ratings);
  });

  it('eloToMargin devuelve 0 en neutralSite con ratings iguales', () => {
    expect(eloToMargin(1500, 1500, 55, true)).toBeCloseTo(0, 5);
  });

  it('eloToMargin favorece al local', () => {
    const m = eloToMargin(1500, 1500, DEFAULT_ELO_CONFIG.hfa, false);
    expect(m).toBeGreaterThan(0);
    expect(m).toBeCloseTo(DEFAULT_ELO_CONFIG.hfa / 25, 4);
  });
});