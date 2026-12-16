-- GridironQuant NFL — Esquema SQLite

CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  match_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  model_version TEXT NOT NULL,
  seed INTEGER NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  home_win_prob REAL NOT NULL,
  away_win_prob REAL NOT NULL,
  tie_prob REAL NOT NULL,
  home_points_mean REAL NOT NULL,
  away_points_mean REAL NOT NULL,
  fair_spread REAL,
  fair_total REAL,
  full_report_json TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0,  -- 1 tras kickoff
  resolved INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_predictions_event ON predictions(event_id);
CREATE INDEX IF NOT EXISTS idx_predictions_resolved ON predictions(resolved, match_date);

CREATE TABLE IF NOT EXISTS prediction_results (
  prediction_id INTEGER PRIMARY KEY,
  actual_home_score INTEGER NOT NULL,
  actual_away_score INTEGER NOT NULL,
  home_win_correct INTEGER NOT NULL,
  margin_error REAL NOT NULL,
  total_error REAL NOT NULL,
  resolved_at TEXT NOT NULL,
  FOREIGN KEY (prediction_id) REFERENCES predictions(id)
);

CREATE TABLE IF NOT EXISTS player_projections_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prediction_id INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  position TEXT NOT NULL,
  team_id TEXT NOT NULL,
  stat_type TEXT NOT NULL,          -- passYards, rushYards, recYards, etc.
  p10 REAL, p25 REAL, p50 REAL, p75 REAL, p90 REAL,
  touchdown_expected REAL,
  td_prob REAL,
  actual_value REAL,
  FOREIGN KEY (prediction_id) REFERENCES predictions(id)
);

CREATE TABLE IF NOT EXISTS season_performance (
  season TEXT PRIMARY KEY,
  model_version TEXT NOT NULL,
  n_predictions INTEGER NOT NULL,
  n_resolved INTEGER NOT NULL,
  winner_accuracy REAL,
  margin_mae REAL,
  total_mae REAL,
  brier_score REAL,
  log_loss REAL,
  ece REAL
);

CREATE TABLE IF NOT EXISTS model_versions (
  version TEXT PRIMARY KEY,
  trained_at TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0
);