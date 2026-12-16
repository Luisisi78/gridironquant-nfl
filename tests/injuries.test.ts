import { describe, it, expect } from 'vitest';
import { parseInjuryStatuses, mapInjuryStatus, availability } from '../src/engine/injuryStatus';
import { evaluateInjuryImpact } from '../src/engine/injuries';
import { evaluateQbImpact } from '../src/engine/quarterback';
import { projectPlayer } from '../src/engine/playerProjection';
import { PlayerInfo } from '../src/types';
import { makeMeta } from '../src/services/dataQuality';

// Forma REAL de ESPN /injuries (verificada 2026-12-16): athlete sin id,
// el id va en links/headshot.
const ESPN_FIXTURE = {
  injuries: [
    {
      id: '17',
      displayName: 'New England Patriots',
      injuries: [
        {
          status: 'Out',
          athlete: {
            displayName: 'Drake Maye',
            links: [{ href: 'https://www.espn.com/nfl/player/_/id/4431452/drake-maye' }],
            headshot: { href: 'https://a.espncdn.com/i/headshots/nfl/players/full/4431452.png' },
            position: { abbreviation: 'QB' },
          },
        },
        {
          status: 'Injured Reserve',
          athlete: {
            displayName: 'Jeremiyah Love',
            links: [{ href: 'sportscenter://x-callback-url/showClubhouse?uid=s:20~l:28~a:1234567' }],
          },
        },
        {
          status: 'Suspension',
          athlete: {
            displayName: 'Chuck Clark',
            headshot: { href: 'https://a.espncdn.com/i/headshots/nfl/players/full/3045463.png' },
          },
        },
        { status: 'Questionable', athlete: { displayName: 'Sin Id' } },
      ],
    },
  ],
};

const player = (partial: Partial<PlayerInfo>): PlayerInfo => ({
  id: '1', name: 'Jugador', position: 'WR', teamId: '17',
  status: 'ACTIVE', stats: {}, meta: makeMeta('test'),
  ...partial,
});

describe('parseInjuryStatuses (forma real ESPN)', () => {
  it('extrae el id desde links/headshot aunque athlete.id no exista', () => {
    const { statusByPlayerId, total, matched } = parseInjuryStatuses(ESPN_FIXTURE);
    expect(total).toBe(4);
    expect(matched).toBe(3);
    expect(statusByPlayerId.get('4431452')).toBe('OUT');
  });

  it('Injured Reserve y Suspension cuentan como OUT', () => {
    const { statusByPlayerId } = parseInjuryStatuses(ESPN_FIXTURE);
    expect(statusByPlayerId.get('1234567')).toBe('OUT');
    expect(statusByPlayerId.get('3045463')).toBe('OUT');
    expect(mapInjuryStatus('Doubtful')).toBe('DOUBTFUL');
    expect(mapInjuryStatus('Questionable')).toBe('QUESTIONABLE');
  });
});

describe('evaluateInjuryImpact', () => {
  const roster = [
    player({ id: 'w1', name: 'WR1', status: 'OUT' }),
    player({ id: 'w2', name: 'WR2' }),
    player({ id: 'w3', name: 'WR3' }),
    player({ id: 'r1', name: 'RB1', position: 'RB', status: 'QUESTIONABLE' }),
  ];

  it('un OUT sí resta puntos al equipo (antes siempre 0)', () => {
    const inj = evaluateInjuryImpact(roster, '17');
    expect(inj.totalPointsDelta).toBeLessThan(0);
    expect(inj.affectedPlayers.map((a) => a.name)).toContain('WR1');
  });

  it('el volumen del OUT se redistribuye a compañeros de posición', () => {
    const inj = evaluateInjuryImpact(roster, '17');
    expect(inj.volumeMultipliers['w2']).toBeGreaterThan(1);
    expect(inj.volumeMultipliers['w3']).toBeGreaterThan(1);
    expect(inj.volumeMultipliers['w1']).toBeUndefined();
  });

  it('Questionable pesa parcial, menos que Out', () => {
    const q = evaluateInjuryImpact(
      [player({ id: 'r1', position: 'RB', status: 'QUESTIONABLE' })], '17');
    const o = evaluateInjuryImpact(
      [player({ id: 'r1', position: 'RB', status: 'OUT' })], '17');
    expect(Math.abs(q.totalPointsDelta)).toBeLessThan(Math.abs(o.totalPointsDelta));
    expect(availability('DOUBTFUL')).toBe(0.25);
  });

  it('el QB no se penaliza aquí (lo captura ridge/QB, sin doble conteo)', () => {
    const inj = evaluateInjuryImpact(
      [player({ id: 'q1', position: 'QB', status: 'OUT' })], '17');
    expect(inj.totalPointsDelta).toBe(0);
  });
});

describe('QB titular fuera', () => {
  it('delta negativo con prior declarado si no hay stats', () => {
    const qbs = [
      player({ id: '4431452', name: 'Drake Maye', position: 'QB', status: 'OUT' }),
      player({ id: '9', name: 'Suplente', position: 'QB' }),
    ];
    const impact = evaluateQbImpact(qbs, undefined, 'Drake Maye');
    expect(impact.starterAbsent).toBe(true);
    expect(impact.expectedPointsDelta).toBe(-3);
    expect(impact.qbId).toBe('9');
  });
});

describe('proyecciones con disponibilidad y redistribución', () => {
  const base = {
    teamTotalPoints: 24, opponentDefPassEpa: 0, opponentDefRushEpa: 0, seed: 7,
  };
  it('redistribución sube la proyección del compañero', () => {
    const p = player({ id: 'w2', name: 'WR2' });
    const normal = projectPlayer({ player: p, ...base });
    const boosted = projectPlayer({ player: p, ...base, volumeMultiplier: 1.4 });
    expect(boosted.recYards!.p50).toBeGreaterThan(normal.recYards!.p50);
  });
  it('Doubtful baja la proyección esperada', () => {
    const p = player({ id: 'w2', name: 'WR2', status: 'DOUBTFUL' });
    const full = projectPlayer({ player: p, ...base, availability: 1 });
    const doubtful = projectPlayer({ player: p, ...base, availability: availability('DOUBTFUL') });
    expect(doubtful.recYards!.p50).toBeLessThan(full.recYards!.p50);
  });
});
