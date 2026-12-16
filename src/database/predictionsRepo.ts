import { getDb } from './db';
import { PredictionReport } from '../types/prediction';

export interface StoredPredictionRow {
  id: number;
  event_id: string;
  match_date: string;
  created_at: string;
  model_version: string;
  seed: number;
  home_team: string;
  away_team: string;
  home_win_prob: number;
  away_win_prob: number;
  tie_prob: number;
  home_points_mean: number;
  away_points_mean: number;
  fair_spread: number | null;
  fair_total: number | null;
  full_report_json: string;
  locked: number;
  resolved: number;
}

export async function savePrediction(report: PredictionReport): Promise<number> {
  const db = await getDb();
  const now = new Date().toISOString();
  const res = await db.run(
    `INSERT INTO predictions (event_id, match_date, created_at, model_version, seed,
      home_team, away_team, home_win_prob, away_win_prob, tie_prob,
      home_points_mean, away_points_mean, fair_spread, fair_total, full_report_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      report.match.eventId,
      report.match.date,
      now,
      report.modelVersion,
      report.seed,
      report.match.home.abbreviation,
      report.match.away.abbreviation,
      report.simulation.homeWinProb,
      report.simulation.awayWinProb,
      report.simulation.tieProb,
      report.simulation.homeScoreMean,
      report.simulation.awayScoreMean,
      report.simulation.fairSpread,
      report.simulation.fairTotal,
      JSON.stringify(report),
    ]
  );
  const id = res.lastId ?? 0;

  // Guardar proyecciones individuales
  for (const p of report.playerProjections) {
    const stats: [string, any][] = [];
    if (p.passYards) stats.push(['passYards', p.passYards]);
    if (p.rushYards) stats.push(['rushYards', p.rushYards]);
    if (p.recYards) stats.push(['recYards', p.recYards]);
    if (p.receptions) stats.push(['receptions', p.receptions]);
    if (p.carries) stats.push(['carries', p.carries]);
    for (const [statType, dist] of stats) {
      await db.run(
        `INSERT INTO player_projections_history
         (prediction_id, player_id, player_name, position, team_id, stat_type, p10, p25, p50, p75, p90, touchdown_expected, td_prob)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, p.playerId, p.name, p.position, p.teamId, statType,
          dist.p10, dist.p25, dist.p50, dist.p75, dist.p90,
          p.touchdowns, p.tdProb,
        ]
      );
    }
  }
  return id;
}

export async function listPredictions(limit = 50): Promise<StoredPredictionRow[]> {
  const db = await getDb();
  return db.query<StoredPredictionRow>(
    `SELECT * FROM predictions ORDER BY created_at DESC LIMIT ?`,
    [limit]
  );
}

export async function lockPrediction(id: number): Promise<void> {
  const db = await getDb();
  await db.run(`UPDATE predictions SET locked = 1 WHERE id = ?`, [id]);
}

export async function resolvePrediction(
  id: number, homeScore: number, awayScore: number
): Promise<void> {
  const db = await getDb();
  const rows = await db.query<StoredPredictionRow>(`SELECT * FROM predictions WHERE id = ?`, [id]);
  if (rows.length === 0) return;
  const row = rows[0];

  const actualHomeWin = homeScore > awayScore ? 1 : homeScore < awayScore ? 0 : 0.5;
  const predHomeWin = row.home_win_prob;
  const homeWinCorrect = (predHomeWin >= 0.5 && homeScore > awayScore) ||
                         (predHomeWin < 0.5 && homeScore < awayScore) ? 1 : 0;

  const predictedMargin = row.home_points_mean - row.away_points_mean;
  const actualMargin = homeScore - awayScore;
  const predictedTotal = row.home_points_mean + row.away_points_mean;
  const actualTotal = homeScore + awayScore;

  await db.run(
    `INSERT OR REPLACE INTO prediction_results
     (prediction_id, actual_home_score, actual_away_score, home_win_correct, margin_error, total_error, resolved_at)
     VALUES (?,?,?,?,?,?,?)`,
    [
      id, homeScore, awayScore, homeWinCorrect,
      Math.abs(predictedMargin - actualMargin),
      Math.abs(predictedTotal - actualTotal),
      new Date().toISOString(),
    ]
  );
  await db.run(`UPDATE predictions SET resolved = 1 WHERE id = ?`, [id]);
  void actualHomeWin;
}

export async function getPredictionById(id: number): Promise<PredictionReport | null> {
  const db = await getDb();
  const rows = await db.query<StoredPredictionRow>(`SELECT * FROM predictions WHERE id = ?`, [id]);
  if (rows.length === 0) return null;
  return JSON.parse(rows[0].full_report_json) as PredictionReport;
}

export interface PerformanceRow {
  season: string;
  model_version: string;
  n_predictions: number;
  n_resolved: number;
  winner_accuracy: number;
  margin_mae: number;
  total_mae: number;
  brier_score: number;
  log_loss: number;
  ece: number;
}

export async function getSeasonPerformance(): Promise<PerformanceRow[]> {
  const db = await getDb();
  return db.query<PerformanceRow>(`SELECT * FROM season_performance ORDER BY season DESC`);
}