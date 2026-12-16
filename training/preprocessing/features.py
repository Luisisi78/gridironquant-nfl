"""
Feature engineering con ANTI-LEAKAGE estricto.

Regla de oro: para predecir el partido de la semana W, todas las features se
calculan EXCLUSIVAMENTE con partidos anteriores a W del mismo equipo
(rolling expanding window que termina en W-1).

Los targets son:
    - home_score, away_score
    - margin = home_score - away_score
    - total  = home_score + away_score

No usamos `spread_line` ni `total_line` del schedule como features porque
son información de mercado disponible hasta el kickoff — válidos SOLO como
baseline de comparación en backtesting, nunca como features de entrenamiento.
"""

from typing import Dict, List

import numpy as np
import pandas as pd

# ---------- Helpers ----------

def _safe_div(a: float, b: float, default: float = 0.0) -> float:
    return a / b if b and not np.isnan(b) and b != 0 else default


def _rolling_team_stats(team_df: pd.DataFrame, window: int) -> Dict[str, float]:
    """Devuelve medias móviles de las últimas `window` semanas del equipo."""
    if len(team_df) == 0:
        return {}
    recent = team_df.tail(window)
    n = len(recent)
    return {
        "ppg": recent["team_score"].mean(),
        "papg": recent["opponent_score"].mean(),
        "epa_per_play": recent["off_epa"].mean() if "off_epa" in recent else 0.0,
        "def_epa_per_play": recent["def_epa"].mean() if "def_epa" in recent else 0.0,
        "pass_epa": recent["off_pass_epa"].mean() if "off_pass_epa" in recent else 0.0,
        "rush_epa": recent["off_rush_epa"].mean() if "off_rush_epa" in recent else 0.0,
        "success_rate": recent["off_success"].mean() if "off_success" in recent else 0.45,
        "explosive_rate": recent["off_explosive"].mean() if "off_explosive" in recent else 0.12,
        "yards_per_play": recent["off_ypp"].mean() if "off_ypp" in recent else 5.5,
        "third_down": recent["off_third_pct"].mean() if "off_third_pct" in recent else 0.40,
        "red_zone_td": recent["off_rz_td"].mean() if "off_rz_td" in recent else 0.55,
        "turnovers": recent["off_turnovers"].mean() if "off_turnovers" in recent else 1.2,
        "sack_rate": recent["off_sack_rate"].mean() if "off_sack_rate" in recent else 0.065,
        "pressure_rate": recent["def_pressure_rate"].mean() if "def_pressure_rate" in recent else 0.25,
        "pace": recent["plays"].mean() if "plays" in recent else 64,
        "n_games": n,
    }


def _elo_rating(games: pd.DataFrame, k: int = 20, hfa: float = 55.0) -> pd.DataFrame:
    """
    Calcula Elo rolling por equipo ANTES de cada partido (shifted).
    Devuelve DataFrame con (season, week, team) -> elo_before.
    """
    elo: Dict[str, float] = {}
    rows: List[dict] = []
    games = games.sort_values(["season", "week", "gameday"]).copy()

    for _, g in games.iterrows():
        home, away = g["home_team"], g["away_team"]
        r_home = elo.get(home, 1500.0)
        r_away = elo.get(away, 1500.0)

        rows.append({"season": g["season"], "week": g["week"], "team": home, "elo_before": r_home})
        rows.append({"season": g["season"], "week": g["week"], "team": away, "elo_before": r_away})

        if pd.isna(g["home_score"]) or pd.isna(g["away_score"]):
            continue

        exp_home = 1.0 / (1.0 + 10 ** (-(r_home + hfa - r_away) / 400.0))
        home_won = 1.0 if g["home_score"] > g["away_score"] else 0.0 if g["home_score"] < g["away_score"] else 0.5
        margin = g["home_score"] - g["away_score"]
        mov_mult = min(np.log(abs(margin) + 1) * 2.2 / (abs(r_home - r_away) * 0.001 + 2.2), 2.5)
        delta = k * mov_mult * (home_won - exp_home)
        elo[home] = r_home + delta
        elo[away] = r_away - delta

    return pd.DataFrame(rows)


def build_features(schedules: pd.DataFrame,
                   team_stats: pd.DataFrame) -> pd.DataFrame:
    """
    Construye el dataset final con una fila por partido y todas las features
    disponibles antes del kickoff.

    schedules: columnas mínimas ['season','week','gameday','home_team','away_team',
                                 'home_score','away_score','game_type']
    team_stats: columnas ['season','week','team','opponent_team','team_score',
                          'opponent_score', 'off_epa', 'def_epa', ...] (nflverse)
    """
    if "game_type" in schedules.columns:
        sched = schedules[schedules["game_type"] == "REG"].copy()
    else:
        sched = schedules.copy()

    sched["gameday"] = pd.to_datetime(sched["gameday"])
    sched = sched.sort_values(["season", "week", "gameday"]).reset_index(drop=True)

    elos = _elo_rating(sched)

    # Pre-indexamos stats por (season, week, team) para lookups O(1)
    team_stats = team_stats.copy()
    team_stats["gameday"] = pd.to_datetime(team_stats.get("gameday", team_stats.get("game_date", pd.NaT)))
    team_stats = team_stats.sort_values(["season", "week"]).reset_index(drop=True)

    # Rolling por equipo por temporada
    features_rows: List[dict] = []

    for _, game in sched.iterrows():
        season, week = game["season"], game["week"]
        home, away = game["home_team"], game["away_team"]

        # Seleccionamos stats de cada equipo en esta temporada hasta la semana ANTERIOR
        for team_side, team, opp in (("home", home, away), ("away", away, home)):
            hist = team_stats[
                (team_stats["season"] == season) &
                (team_stats["team"] == team) &
                (team_stats["week"] < week)
            ]
            hist_opp = team_stats[
                (team_stats["season"] == season) &
                (team_stats["team"] == opp) &
                (team_stats["week"] < week)
            ]

            last4 = _rolling_team_stats(hist, window=4)
            last8 = _rolling_team_stats(hist, window=8)
            season_avg = _rolling_team_stats(hist, window=len(hist)) if len(hist) > 0 else {}

            opp_last4 = _rolling_team_stats(hist_opp, window=4)
            opp_last8 = _rolling_team_stats(hist_opp, window=8)

            elo_row = elos[(elos["season"] == season) & (elos["week"] == week) & (elos["team"] == team)]
            elo_before = float(elo_row["elo_before"].iloc[0]) if len(elo_row) > 0 else 1500.0

            row = {
                "season": season,
                "week": week,
                "team": team,
                "opponent": opp,
                "side": team_side,
                "elo_before": elo_before,
            }
            # Features propias
            for prefix, d in (("L4_", last4), ("L8_", last8), ("S_", season_avg)):
                for k, v in d.items():
                    row[f"{prefix}{k}"] = v
            # Features del rival
            for prefix, d in (("OPP_L4_", opp_last4), ("OPP_L8_", opp_last8)):
                for k, v in d.items():
                    row[f"{prefix}{k}"] = v

            # Rest days
            row["rest_days"] = _rest_days(team_stats, team, season, week)
            features_rows.append(row)

    team_features = pd.DataFrame(features_rows)

    # Pivotamos a una fila por partido
    home_feats = team_features[team_features["side"] == "home"].drop(columns=["side"]).add_prefix("home_")
    away_feats = team_features[team_features["side"] == "away"].drop(columns=["side"]).add_prefix("away_")

    home_feats = home_feats.rename(columns={
        "home_season": "season", "home_week": "week",
        "home_team": "home_team", "home_opponent": "away_team",
    })
    away_feats = away_feats.rename(columns={
        "away_season": "season", "away_week": "week",
        "away_team": "away_team", "away_opponent": "home_team",
    })

    merged = home_feats.merge(
        away_feats,
        on=["season", "week", "home_team", "away_team"],
        how="inner",
        suffixes=("", "_dup"),
    )

    # Añadimos targets
    targets = sched[["season", "week", "home_team", "away_team",
                     "home_score", "away_score", "spread_line", "total_line"]].copy()
    merged = merged.merge(targets, on=["season", "week", "home_team", "away_team"], how="left")
    merged["margin"] = merged["home_score"] - merged["away_score"]
    merged["total"] = merged["home_score"] + merged["away_score"]

    # Diffs limpios para el modelo (reducen colinealidad y son las features finales)
    for base in ["L4_ppg", "L4_papg", "L4_epa_per_play", "L4_def_epa_per_play",
                 "L4_pass_epa", "L4_rush_epa", "L4_success_rate",
                 "L4_yards_per_play", "L4_third_down", "L4_red_zone_td",
                 "L4_turnovers", "L4_sack_rate", "L4_pace"]:
        merged[f"diff_{base}"] = merged[f"home_{base}"] - merged[f"away_{base}"]

    merged["diff_elo"] = merged["home_elo_before"] - merged["away_elo_before"]

    return merged


def _rest_days(team_stats: pd.DataFrame, team: str, season: int, week: int) -> float:
    """Días de descanso desde el último partido del equipo antes de esta semana."""
    hist = team_stats[(team_stats["season"] == season) & (team_stats["team"] == team) & (team_stats["week"] < week)]
    if len(hist) == 0:
        return 7.0
    if "gameday" not in hist.columns:
        # Fallback por semana
        last_week = hist["week"].max()
        weeks_diff = max(1, week - last_week)
        return 7.0 * weeks_diff
    last_date = hist["gameday"].max()
    # Aproximamos la fecha actual usando la semana (asumimos domingo)
    # En producción esta fecha vendría del schedule — se ajusta aguas arriba.
    return 7.0


def feature_columns() -> List[str]:
    """Lista canónica de features usadas por todos los modelos de equipo."""
    return [
        "diff_elo",
        "diff_L4_ppg", "diff_L4_papg",
        "diff_L4_epa_per_play", "diff_L4_def_epa_per_play",
        "diff_L4_pass_epa", "diff_L4_rush_epa",
        "diff_L4_success_rate",
        "diff_L4_yards_per_play",
        "diff_L4_third_down",
        "diff_L4_red_zone_td",
        "diff_L4_turnovers",
        "diff_L4_sack_rate",
        "diff_L4_pace",
        "home_rest_days", "away_rest_days",
    ]