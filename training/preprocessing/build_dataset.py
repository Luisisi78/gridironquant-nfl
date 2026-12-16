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

    # Normalizamos nombres de columnas a los que espera `features.py`
    ts = team_stats.copy()
    ts["team"] = ts.get("team", ts.get("team_id"))
    ts["week"] = ts["week"].astype(int)
    ts["season"] = ts["season"].astype(int)
    if "opponent_score" not in ts.columns and "opponent_team_score" in ts.columns:
        ts["opponent_score"] = ts["opponent_team_score"]
    if "team_score" not in ts.columns and "team_score" not in ts:
        # nflverse stats_team usa `points` o `team_score`
        ts["team_score"] = ts.get("team_score", ts.get("points", 0))

    # Mapeo a nombres estándar usados por features.py
    rename = {
        "off_epa": "off_epa",
        "def_epa": "def_epa",
        "off_pass_epa": "off_pass_epa",
        "off_rush_epa": "off_rush_epa",
        "off_success": "off_success",
        "off_explosive": "off_explosive",
        "off_ypp": "off_ypp",
        "off_third_pct": "off_third_pct",
        "off_rz_td": "off_rz_td",
        "off_turnovers": "off_turnovers",
        "off_sack_rate": "off_sack_rate",
        "def_pressure_rate": "def_pressure_rate",
        "plays": "plays",
    }
    for src, dst in rename.items():
        if src not in ts.columns and dst not in ts.columns:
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