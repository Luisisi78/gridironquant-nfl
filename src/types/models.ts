export interface ModelPrediction {
  homePoints: number;
  awayPoints: number;
  margin: number;       // home - away
  total: number;
  homeWinProb: number;
  awayWinProb: number;
  tieProb: number;
  model: string;
}

export interface ModelReliability {
  brierScore: number;
  logLoss: number;
  ece: number;
  maeHomePoints: number;
  maeAwayPoints: number;
  maeMargin: number;
  maeTotal: number;
  calibratedOn: string;
  sampleSize: number;
  season: string;
}

export interface PlayerProjection {
  playerId: string;
  name: string;
  position: string;
  teamId: string;
  passYards?: { p10: number; p25: number; p50: number; p75: number; p90: number; };
  rushYards?: { p10: number; p25: number; p50: number; p75: number; p90: number; };
  recYards?:  { p10: number; p25: number; p50: number; p75: number; p90: number; };
  receptions?:{ p10: number; p25: number; p50: number; p75: number; p90: number; };
  carries?:   { p10: number; p25: number; p50: number; p75: number; p90: number; };
  touchdowns: number;
  tdProb: number;
  thresholds?: Record<string, number>;
}