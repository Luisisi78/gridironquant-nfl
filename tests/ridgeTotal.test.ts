import { describe, it, expect } from 'vitest';
import { fitRidge, ridgePredictTotal, inferProbableQb } from '../src/engine/ridgeTotal';
import { applyTotalCalibration, TOTAL_CALIBRATION } from '../src/engine/calibration';
import { processHistoricalElo, ratingsForSeason, DEFAULT_ELO_CONFIG } from '../src/engine/elo';
import { NflverseGame } from '../src/services/nflverseService';

function game(partial: Partial<NflverseGame>): NflverseGame {
  return {
    season: 2025, week: 1, gameday: '2025-09-07',
    homeTeam: 'KC', awayTeam: 'BUF', homeScore: 27, awayScore: 20,
    neutral: false, homeRest: 7, awayRest: 7, roof: 'outdoors',
    tempF: 70, windMph: 5,
    homeQbId: 'qb-kc', awayQbId: 'qb-buf',
    homeQbName: 'QB KC', awayQbName: 'QB BUF',
    ...partial,
  };
}

function history(nWeeks = 60): NflverseGame[] {
  const teams = ['KC', 'BUF', 'SF', 'DAL'];
  const out: NflverseGame[] = [];
  for (let w = 0; w < nWeeks; w++) {
    const day = new Date(Date.UTC(2024, 8, 1 + w * 7)).toISOString().slice(0, 10);
    const pairs: [string, string][] = [
      [teams[w % 4], teams[(w + 1) % 4]],
      [teams[(w + 2) % 4], teams[(w + 3) % 4]],
    ];
    for (const [h, a] of pairs) {
      out.push(game({
        gameday: day, homeTeam: h, awayTeam: a,
        homeScore: 24 + ((w * 7) % 14), awayScore: 20 + ((w * 5) % 12),
        homeQbId: `qb-${h}`, awayQbId: `qb-${a}`,
        homeQbName: `QB ${h}`, awayQbName: `QB ${a}`,
      }));
    }
  }
  return out;
}

describe('Ridge del total', () => {
  it('ajusta y predice un total plausible con flags vacíos', () => {
    const games = history();
    const m = fitRidge(games, '2026-01-01');
    expect(m).not.toBeNull();
    const pred = ridgePredictTotal(m!, {
      home: 'KC', away: 'BUF', neutral: false,
      homeQb: { id: 'qb-KC', mode: 'known' },
      awayQb: { id: 'qb-BUF', mode: 'known' },
      homeRest: 7, awayRest: 7, roof: 'outdoors', tempF: 70, windMph: 5,
    });
    expect(pred.total).toBeGreaterThan(30);
    expect(pred.total).toBeLessThan(65);
    expect(pred.flags).toEqual([]);
  });

  it('anti-fuga: ignora partidos desde asOf y devuelve null sin histórico', () => {
    const games = history();
    expect(fitRidge(games, '2024-09-01')).toBeNull();
    const m = fitRidge(games, '2025-09-01');
    expect(m!.nGames).toBeLessThan(games.length);
  });

  it('degradación explícita: QB desconocido y equipo no visto generan flags', () => {
    const m = fitRidge(history(), '2026-01-01')!;
    const pred = ridgePredictTotal(m, {
      home: 'XXX', away: 'BUF', neutral: false,
      homeQb: { id: null, mode: 'unknown' },
      awayQb: { id: 'qb-BUF', mode: 'known' },
      homeRest: null, awayRest: 7, roof: null, tempF: null, windMph: null,
    });
    expect(pred.flags).toContain('qb_unknown:home');
    expect(pred.flags).toContain('team_unseen:XXX');
    expect(pred.flags).toContain('cov_missing:rest');
  });

  it('inferProbableQb usa el último titular y pasa a replacement si está fuera', () => {
    const games = history();
    expect(inferProbableQb(games, 'KC', '2026-01-01')).toEqual({ id: 'qb-KC', mode: 'known' });
    expect(inferProbableQb(games, 'KC', '2026-01-01', ['QB KC']).mode).toBe('replacement');
    expect(inferProbableQb(games, 'ZZZ', '2026-01-01').mode).toBe('unknown');
  });

  it('calibración del total aplica intercept + slope · ridge', () => {
    expect(applyTotalCalibration(45)).toBeCloseTo(
      TOTAL_CALIBRATION.intercept + TOTAL_CALIBRATION.slope * 45, 10);
    // Encoge totales extremos hacia la media (slope < 1).
    expect(applyTotalCalibration(60)).toBeLessThan(60);
    expect(applyTotalCalibration(30)).toBeGreaterThan(30);
  });
});

describe('Elo 538', () => {
  it('parámetros 538: K=20, HFA=48, regresión 1/3', () => {
    expect(DEFAULT_ELO_CONFIG.k).toBe(20);
    expect(DEFAULT_ELO_CONFIG.hfa).toBe(48);
    expect(DEFAULT_ELO_CONFIG.seasonRegression).toBeCloseTo(1 / 3, 10);
  });

  it('regresa 1/3 a la media al cambiar de temporada', () => {
    const state = processHistoricalElo([
      { dateIso: '2025-12-20T00:00:00Z', homeTeam: 'A', awayTeam: 'B', homeScore: 35, awayScore: 10 },
    ]);
    const before = state.ratings.A;
    expect(before).toBeGreaterThan(1500);
    const next = ratingsForSeason(state, 2026);
    expect(next.A).toBeCloseTo(before + (1500 - before) / 3, 10);
    // Misma temporada: sin regresión.
    expect(ratingsForSeason(state, 2025).A).toBe(before);
  });
});
