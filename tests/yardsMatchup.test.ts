import { describe, it, expect } from 'vitest';
import { computeYardMatchup } from '../src/engine/yardsMatchup';
import { TeamStats } from '../src/types';

function stats(partial: Partial<TeamStats>): TeamStats {
  return {
    teamId: '1', gamesPlayed: 13, pointsFor: 300, pointsAgainst: 250,
    passYards: 0, rushYards: 0, yardsPerPlay: 5.5,
    epaPerPlay: 0, passEpa: 0, rushEpa: 0, successRate: 0.45,
    explosiveRate: 0.12, thirdDownConv: 0.4, redZoneTdRate: 0.55,
    turnovers: 0, sackRate: 0.065, pressureRate: 0.25,
    pacePlaysPerGame: 64, restDays: 7,
    meta: { source: 'test', updatedAt: '', status: 'verified' },
    ...partial,
  };
}

describe('computeYardMatchup', () => {
  it('promedia ofensiva propia con defensiva rival', () => {
    const home = stats({ passYardsPerGame: 260, rushYardsPerGame: 120, passYardsAllowedPerGame: 200, rushYardsAllowedPerGame: 100 });
    const away = stats({ passYardsPerGame: 220, rushYardsPerGame: 140, passYardsAllowedPerGame: 240, rushYardsAllowedPerGame: 110 });
    const m = computeYardMatchup(home, away)!;
    expect(m.home.expectedPassYds).toBe(250);
    expect(m.home.expectedRushYds).toBe(115);
    expect(m.home.expectedTotalYds).toBe(365);
    expect(m.away.expectedPassYds).toBe(210);
    expect(m.away.expectedTotalYds).toBe(330);
  });
  it('devuelve null si ESPN no dio algún campo (sin rellenar)', () => {
    const home = stats({ passYardsPerGame: 260, rushYardsPerGame: 120 });
    const away = stats({ passYardsPerGame: 220, rushYardsPerGame: 140, passYardsAllowedPerGame: 240, rushYardsAllowedPerGame: 110 });
    expect(computeYardMatchup(home, away)).toBeNull();
  });
});
