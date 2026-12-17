import { MatchInfo, PlayerInfo, TeamStats, WeatherData, DataMeta } from './index';
import { PlayerProjection, ModelPrediction, ModelReliability } from './models';

export interface ManualAdjustments {
  homeStats?: Partial<TeamStats>;
  awayStats?: Partial<TeamStats>;
  weather?: Partial<WeatherData>;
  homePlayers?: PlayerInfo[];
  awayPlayers?: PlayerInfo[];
  qbOverride?: { homeQbId?: string; awayQbId?: string };
  qbAvailable?: { home?: boolean; away?: boolean };
}

export interface SimulationResult {
  homeWinProb: number;
  awayWinProb: number;
  tieProb: number;
  homeScoreMean: number;
  awayScoreMean: number;
  homeScoreMedian: number;
  awayScoreMedian: number;
  marginMean: number;
  fairSpread: number;   // negative if home favored
  fairTotal: number;
  closeGameProb: number;  // |margin| <= 3
  marginPercentiles: { p10: number; p50: number; p90: number; };
  homeScoreDist: number[];
  awayScoreDist: number[];
  seed: number;
  nSims: number;
}

export interface FactorContribution {
  factor: string;
  delta: number;   // en puntos de margen (home - away) o total
  target: 'margin' | 'total';
}

export interface YardMatchupSide {
  offPassYpg: number; defPassAllowedYpg: number; expectedPassYds: number;
  offRushYpg: number; defRushAllowedYpg: number; expectedRushYds: number;
  expectedTotalYds: number;
}
export interface YardMatchup { home: YardMatchupSide; away: YardMatchupSide }

export interface PredictionReport {
  match: MatchInfo;
  teamModels: ModelPrediction[];
  ensemble: ModelPrediction;
  simulation: SimulationResult;
  factors: FactorContribution[];
  playerProjections: PlayerProjection[];
  reliability: ModelReliability;
  dataQuality: { home: DataMeta; away: DataMeta; weather: DataMeta; };
  generatedAt: string;
  modelVersion: string;
  seed: number;
  /** Avisos de fallback/datos faltantes, visibles para el usuario. */
  notes?: string[];
  /** Matchup ofensiva vs defensiva rival (yardas/partido, ESPN). Solo
   *  informativo: el backtest 2022-2024 no mostró mejora al meterlo al
   *  motor. undefined si ESPN no dio los campos. */
  yardMatchup?: YardMatchup;
  /** Bajas estructuradas para el reporte IA (.txt). */
  injuries?: { teamAbbr: string; name: string; position: string; status: string }[];
  injuryAdjHome?: number;
  injuryAdjAway?: number;
  /** false = ESPN no dio lesiones cruzables; no asumir plantel completo. */
  injuriesOk?: boolean;
}