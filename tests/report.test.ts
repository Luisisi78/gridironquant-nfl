import { buildReport, type GameReport } from '../src/services/reportExport';
import type { PredictionReport } from '../src/types/prediction';

const dist = (p50: number) => ({ p10: p50 - 20, p25: p50 - 10, p50, p75: p50 + 10, p90: p50 + 20 });

const report = {
  match: {
    eventId: '1', date: '2026-12-18T01:15Z', status: 'pre',
    home: { id: '24', abbreviation: 'LAC', name: 'Chargers', displayName: 'Los Angeles Chargers' },
    away: { id: '25', abbreviation: 'SF', name: '49ers', displayName: 'San Francisco 49ers' },
  },
  teamModels: [
    { model: 'elo', homePoints: 16.8, awayPoints: 28.2, margin: -11.4, total: 45, homeWinProb: 0.2, awayWinProb: 0.8, tieProb: 0 },
    { model: 'gq_cavm_db · 25% features', homePoints: 22.6, awayPoints: 26.1, margin: -3.5, total: 48.7, homeWinProb: 0.397, awayWinProb: 0.603, tieProb: 0 },
  ],
  ensemble: { model: 'ensemble+adj', homePoints: 16.4, awayPoints: 26.0, margin: -9.6, total: 42.4, homeWinProb: 0.238, awayWinProb: 0.762, tieProb: 0 },
  simulation: {
    homeWinProb: 0.238, awayWinProb: 0.762, tieProb: 0,
    homeScoreMean: 16.4, awayScoreMean: 26.0, homeScoreMedian: 16, awayScoreMedian: 26,
    marginMean: -9.6, fairSpread: 9.6, fairTotal: 42.4, closeGameProb: 0.2,
    marginPercentiles: { p10: -27, p50: -10, p90: 8 },
    homeScoreDist: [], awayScoreDist: [], seed: 42, nSims: 60000,
  },
  factors: [],
  playerProjections: [
    { playerId: '1', name: 'Christian McCaffrey', position: 'RB', teamId: '25', rushYards: dist(82), recYards: dist(38), receptions: dist(5), carries: dist(18), touchdowns: 0.9, tdProb: 0.62 },
    { playerId: '2', name: 'Brock Purdy', position: 'QB', teamId: '25', passYards: dist(252), rushYards: dist(12), touchdowns: 1.8, tdProb: 0.85 },
  ],
  reliability: { brierScore: 0, logLoss: 0, ece: 0, maeHomePoints: 0, maeAwayPoints: 0, maeMargin: 0, maeTotal: 0, calibratedOn: '', sampleSize: 0, season: '' },
  dataQuality: {} as PredictionReport['dataQuality'],
  generatedAt: '2026-12-17T23:00:00Z', modelVersion: 'test', seed: 42,
  notes: ['GQ-CAVM-DB ejecutado (46/181 features disponibles).'],
  injuries: [
    { teamAbbr: 'LAC', name: 'Daiyan Henley', position: 'DEF', status: 'OUT' },
    { teamAbbr: 'SF', name: 'George Kittle', position: 'TE', status: 'QUESTIONABLE' },
  ],
  injuryAdjHome: -2.55, injuryAdjAway: -0.68, injuriesOk: true,
} as PredictionReport;

const game: GameReport = { report, market: { spreadHome: 10, total: 50.5, provider: 'DraftKings' } };

describe('reporte IA ultracompacto NFL', () => {
  const text = buildReport([game], new Date('2026-12-17T23:00:00Z'));
  it('declara cómo leerse y trae ensemble, mercado, percentiles y bajas', () => {
    expect(text).toContain('GQNFL1 2026-12-17');
    expect(text).toContain('SF@LAC');
    expect(text).toContain('pred26.0-16.4 pH24 marg-9.6 tot42.4');
    expect(text).toContain('mkt10.0/50.5');
    expect(text).toContain('pct-27/-10/8');
    expect(text).toContain('bajas SF G.Kittle:Q | LAC D.Henley:O');
  });
  it('modelos en una línea, challenger con cobertura', () => {
    expect(text).toContain('M elo 28.2-16.8 20;gq_cavm_db·25%features 26.1-22.6 40');
  });
  it('props densos p50 con td%, ordenados por td%', () => {
    expect(text).toContain('P SF B.Purdy QB 252 12 - - - 85');
    expect(text).toContain('P SF C.McCaffrey RB - 82 38 5 18 62');
    expect(text.indexOf('B.Purdy')).toBeLessThan(text.indexOf('C.McCaffrey'));
  });
  it('es realmente compacto', () => {
    expect(text.length).toBeLessThan(1100);
  });
  it('sin datos de lesiones se declara', () => {
    const sin = buildReport([{ report: { ...report, injuriesOk: false }, market: null }]);
    expect(sin).toContain('SIN-DATOS-LESIONES');
    expect(sin).toContain('mkt-');
  });
});
