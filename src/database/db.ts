/**
 * Wrapper de SQLite.
 *
 * En Android se usa el plugin nativo `@capacitor-community/sqlite`.
 * En navegador (dev) se usa un fallback en memoria + localStorage para
 * mantener la misma API. En producción móvil siempre se usa SQLite real.
 */

import { Capacitor } from '@capacitor/core';

export interface DbRunResult { changes: number; lastId?: number; }

const isNative = Capacitor.isNativePlatform();

// ---------- Fallback web en memoria ----------
class MemoryDb {
  private tables = new Map<string, any[]>();

  async execute(sql: string): Promise<void> {
    // No-op: aceptamos la creación de tablas sin hacer nada
    void sql;
  }

  async run(sql: string, params: any[] = []): Promise<DbRunResult> {
    // Soporte mínimo INSERT/SELECT para dev
    const m = /INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)/i.exec(sql);
    if (m) {
      const table = m[1];
      const cols = m[2].split(',').map((c) => c.trim());
      const row: Record<string, any> = {};
      cols.forEach((c, i) => (row[c] = params[i]));
      row.id = (this.tables.get(table)?.length ?? 0) + 1;
      if (!this.tables.has(table)) this.tables.set(table, []);
      this.tables.get(table)!.push(row);
      return { changes: 1, lastId: row.id };
    }
    return { changes: 0 };
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const m = /SELECT.*FROM\s+(\w+)/i.exec(sql);
    if (!m) return [];
    const rows = this.tables.get(m[1]) ?? [];
    let filtered = rows;
    if (params.length > 0 && /WHERE/i.test(sql)) {
      // Aplicamos filtrado básico sobre el primer campo = ?
      const keyMatch = /WHERE\s+(\w+)\s*=\s*\?/i.exec(sql);
      if (keyMatch) filtered = rows.filter((r) => r[keyMatch[1]] === params[0]);
    }
    return filtered as T[];
  }

  async close(): Promise<void> { /* no-op */ }
}

class NativeDb {
  private db: any;

  async init(): Promise<void> {
    const mod = await import('@capacitor-community/sqlite');
    const { CapacitorSQLite, SQLiteConnection } = mod as any;
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    const ret = await sqlite.checkConnectionsConsistency();
    const isConn = (await sqlite.isConnection('gridironquant', false)).result;
    if (ret.result && isConn) {
      this.db = await sqlite.retrieveConnection('gridironquant', false);
    } else {
      this.db = await sqlite.createConnection('gridironquant', false, 'no-encryption', 1, false);
    }
    await this.db.open();
  }

  async execute(sql: string): Promise<void> {
    await this.db.execute(sql);
  }

  async run(sql: string, params: any[] = []): Promise<DbRunResult> {
    const res = await this.db.run(sql, params);
    return { changes: res.changes?.changes ?? 0, lastId: res.changes?.lastId };
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const res = await this.db.query(sql, params);
    return (res.values ?? []) as T[];
  }

  async close(): Promise<void> { await this.db.close(); }
}

let instance: MemoryDb | NativeDb | null = null;
let initPromise: Promise<void> | null = null;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL, match_date TEXT NOT NULL, created_at TEXT NOT NULL,
  model_version TEXT NOT NULL, seed INTEGER NOT NULL,
  home_team TEXT NOT NULL, away_team TEXT NOT NULL,
  home_win_prob REAL NOT NULL, away_win_prob REAL NOT NULL, tie_prob REAL NOT NULL,
  home_points_mean REAL NOT NULL, away_points_mean REAL NOT NULL,
  fair_spread REAL, fair_total REAL,
  full_report_json TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0,
  resolved INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_predictions_event ON predictions(event_id);
CREATE INDEX IF NOT EXISTS idx_predictions_resolved ON predictions(resolved, match_date);

CREATE TABLE IF NOT EXISTS prediction_results (
  prediction_id INTEGER PRIMARY KEY,
  actual_home_score INTEGER NOT NULL, actual_away_score INTEGER NOT NULL,
  home_win_correct INTEGER NOT NULL, margin_error REAL NOT NULL,
  total_error REAL NOT NULL, resolved_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS player_projections_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prediction_id INTEGER NOT NULL, player_id TEXT NOT NULL, player_name TEXT NOT NULL,
  position TEXT NOT NULL, team_id TEXT NOT NULL, stat_type TEXT NOT NULL,
  p10 REAL, p25 REAL, p50 REAL, p75 REAL, p90 REAL,
  touchdown_expected REAL, td_prob REAL, actual_value REAL
);

CREATE TABLE IF NOT EXISTS season_performance (
  season TEXT PRIMARY KEY, model_version TEXT NOT NULL,
  n_predictions INTEGER NOT NULL, n_resolved INTEGER NOT NULL,
  winner_accuracy REAL, margin_mae REAL, total_mae REAL,
  brier_score REAL, log_loss REAL, ece REAL
);

CREATE TABLE IF NOT EXISTS model_versions (
  version TEXT PRIMARY KEY, trained_at TEXT NOT NULL,
  manifest_json TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0
);
`;

export async function getDb(): Promise<MemoryDb | NativeDb> {
  if (instance) return instance;
  if (initPromise) { await initPromise; return instance!; }
  initPromise = (async () => {
    if (isNative) {
      const db = new NativeDb();
      await db.init();
      instance = db;
    } else {
      instance = new MemoryDb();
    }
    // Aplicamos el schema (idempotente con IF NOT EXISTS)
    for (const stmt of SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean)) {
      try { await instance!.execute(stmt); } catch { /* ignore */ }
    }
  })();
  await initPromise;
  return instance!;
}

export async function closeDb(): Promise<void> {
  if (instance) { await instance.close(); instance = null; initPromise = null; }
}