import { projectPlayer } from '../src/engine/playerProjection';
import type { PlayerInfo } from '../src/types';

const player = (position: PlayerInfo['position']): PlayerInfo => ({
  id: '1', name: 'Test Player', position, teamId: '25', status: 'ACTIVE',
  stats: {}, meta: { source: 'test', updatedAt: '', status: 'verified' },
});

describe('proyección sin stats de roster usa prior de posición', () => {
  it('QB no queda en 0 yardas ni 0 TD', () => {
    const p = projectPlayer({ player: player('QB'), teamTotalPoints: 24, opponentDefPassEpa: 0, opponentDefRushEpa: 0, seed: 42 });
    expect(p.passYards!.p50).toBeGreaterThan(150);
    expect(p.tdProb).toBeGreaterThan(0.5);
  });
  it('RB/WR/TE tienen tdProb > 0', () => {
    for (const pos of ['RB', 'WR', 'TE'] as const) {
      const p = projectPlayer({ player: player(pos), teamTotalPoints: 24, opponentDefPassEpa: 0, opponentDefRushEpa: 0, seed: 42 });
      expect(p.tdProb).toBeGreaterThan(0.1);
    }
  });
});
