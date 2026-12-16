"""
Construye el dataset maestro listo para entrenar:
  - Une schedules + team stats + player stats + snaps + injuries
  - Aplica feature engineering con anti-leakage
  - Guarda `training/data/master_dataset.parquet` con una fila por partido
  - Guarda `training/data/player_weekly_dataset.parquet` para modelos de jugador

Uso:
    python -m training.preprocessing.build_dataset --seasons 2020 2021 2022 2023 2024
"""

import argparse
from pathlib import Path
from typing import List

import pandas as pd

from .features import build_features, feature_columns

DATA = Path("training/data")


def load_schedules() -> pd.DataFrame:
    return pd.read_csv(DATA / "schedules" / "schedules.csv")


def _concat_seasons(subdir: str, seasons: List[int], pattern: str) -> pd.DataFrame:
    dfs = []
    for s in seasons:
        p = DATA / subdir / pattern.format(season=s)
        if not p.exists():
            print(f"[WARN] falta {p}; se omite")
            continue
        if p.suffix == ".parquet":
            dfs.append(pd.read_parquet(p))
        else:
            dfs.append(pd.read_csv(p))
    return pd.concat(dfs, ignore_index=True) if dfs else pd.DataFrame()


def build_team_dataset(seasons: List[int]) -> pd.DataFrame:
    sched = load_schedules()
    sched = sched[sched["season"].isin(seasons)].copy()

    team_stats = _concat_seasons("team_stats", seasons, "stats_team_week_{season}.parquet")
    if team_stats.empty:
        raise SystemExit("No hay team_stats; ejecuta download_nflverse primero.")

    # Normalizamos a las columnas que espera `features.py`.
    # OJO: stats_team_week de nflverse NO trae marcadores ni EPA agregado;
    # los marcadores salen de schedules (games.csv) y el EPA por jugada se
    # deriva de passing_epa/rushing_epa entre jugadas.
    ts = team_stats.copy()
    ts["week"] = ts["week"].astype(int)
    ts["season"] = ts["season"].astype(int)

    def _col(name: str) -> pd.Series:
        return ts[name].fillna(0) if name in ts.columns else pd.Series(0.0, index=ts.index)

    # Marcadores desde schedules, una fila por equipo-partido
    home = sched[["game_id", "home_team", "home_score", "away_score"]].rename(
        columns={"home_team": "team", "home_score": "team_score", "away_score": "opponent_score"})
    away = sched[["game_id", "away_team", "away_score", "home_score"]].rename(
        columns={"away_team": "team", "away_score": "team_score", "home_score": "opponent_score"})
    scores = pd.concat([home, away], ignore_index=True)
    ts = ts.merge(scores, on=["game_id", "team"], how="left")

    # Jugadas y EPA por jugada (ofensivo)
    dropbacks = _col("attempts") + _col("sacks_suffered")
    ts["plays"] = dropbacks + _col("carries")
    safe_plays = ts["plays"].replace(0, pd.NA)
    ts["off_epa"] = ((_col("passing_epa") + _col("rushing_epa")) / safe_plays).fillna(0.0)
    ts["off_pass_epa"] = (_col("passing_epa") / dropbacks.replace(0, pd.NA)).fillna(0.0)
    ts["off_rush_epa"] = (_col("rushing_epa") / _col("carries").replace(0, pd.NA)).fillna(0.0)
    ts["off_ypp"] = ((_col("passing_yards") + _col("rushing_yards")) / safe_plays).fillna(0.0)
    ts["off_turnovers"] = (_col("passing_interceptions") + _col("rushing_fumbles_lost")
                           + _col("sack_fumbles_lost") + _col("receiving_fumbles_lost"))
    ts["off_sack_rate"] = (_col("sacks_suffered") / dropbacks.replace(0, pd.NA)).fillna(0.0)

    # Defensivo: EPA y presión del rival en el mismo partido
    opp = ts[["game_id", "team", "off_epa", "off_sack_rate"]].rename(
        columns={"team": "opponent_team", "off_epa": "def_epa",
                 "off_sack_rate": "def_pressure_rate"})
    ts = ts.merge(opp, on=["game_id", "opponent_team"], how="left")
    ts["def_epa"] = ts["def_epa"].fillna(0.0)
    ts["def_pressure_rate"] = ts["def_pressure_rate"].fillna(0.0)

    # Columnas que stats_team no trae: features.py usa defaults si faltan,
    # pero las dejamos en 0.0 para que el rolling no truene.
    for dst in ("off_success", "off_explosive", "off_third_pct", "off_rz_td"):
        if dst not in ts.columns:
            ts[dst] = 0.0

    master = build_features(sched, ts)
    master = master.dropna(subset=["home_score", "away_score"])
    print(f"[build_dataset] team master: {len(master)} partidos, {len(master.columns)} columnas")

    out = DATA / "master_dataset.parquet"
    master.to_parquet(out, index=False)
    print(f"[ok] {out}")
    return master


def build_player_dataset(seasons: List[int]) -> pd.DataFrame:
    """Dataset por jugador-semana: stats reales para entrenar modelos individuales."""
    ps = _concat_seasons("player_stats", seasons, "stats_player_week_{season}.parquet")
    if ps.empty:
        print("[WARN] sin player_stats; se omite")
        return pd.DataFrame()
    snaps = _concat_seasons("snap_counts", seasons, "snap_counts_{season}.parquet")

    # Normalizamos columnas relevantes
    keep = [c for c in [
        "season", "week", "player_id", "player_display_name", "position",
        "team", "opponent_team",
        "completions", "attempts", "passing_yards", "passing_tds", "interceptions",
        "passing_epa", "pacr", "passing_air_yards",
        "carries", "rushing_yards", "rushing_tds", "rushing_epa",
        "receptions", "targets", "receiving_yards", "receiving_tds", "receiving_epa",
        "target_share", "air_yards_share",
    ] if c in ps.columns]
    ps = ps[keep].copy()

    if not snaps.empty and "player_id" in snaps.columns and "pct" in snaps.columns:
        snaps_small = snaps[["season", "week", "player_id", "pct"]].rename(columns={"pct": "snap_share"})
        ps = ps.merge(snaps_small, on=["season", "week", "player_id"], how="left")

    out = DATA / "player_weekly_dataset.parquet"
    ps.to_parquet(out, index=False)
    print(f"[ok] {out} ({len(ps)} filas)")
    return ps


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", nargs="+", type=int, default=[2020, 2021, 2022, 2023, 2024])
    args = ap.parse_args()
    build_team_dataset(args.seasons)
    build_player_dataset(args.seasons)


if __name__ == "__main__":
    main()