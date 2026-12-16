"""
Descarga datasets públicos de nflverse (sin API Key, sin registro).

Repositorio: https://github.com/nflverse/nflverse-data
Release URL pattern:
    https://github.com/nflverse/nflverse-data/releases/download/<dataset>/<file>

Datasets usados:
  - schedules:        schedules.csv  (resultados + spreads + totales de cierre)
  - player_stats:     stats_player_week_<season>.parquet  (stats individuales)
  - team_stats:       stats_team_week_<season>.parquet    (stats de equipo por semana)
  - pbp (opcional):   play_by_play_<season>.parquet       (EPA por jugada — pesado)
  - rosters:          roster_<season>.parquet             (posiciones + snap counts)
  - injuries:         injuries_<season>.csv

Uso:
    python -m training.preprocessing.download_nflverse --seasons 2020 2021 2022 2023 2024
"""

import argparse
import io
import os
from pathlib import Path

import pandas as pd
import requests
from tqdm import tqdm

BASE = "https://github.com/nflverse/nflverse-data/releases/download"
OUT_ROOT = Path("training/data")
TIMEOUT = 120


def _ensure(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)


def _download(url: str, dest: Path) -> pd.DataFrame:
    _ensure(dest)
    if dest.exists():
        return _read(dest)
    r = requests.get(url, timeout=TIMEOUT)
    r.raise_for_status()
    dest.write_bytes(r.content)
    return _read(dest)


def _read(path: Path) -> pd.DataFrame:
    if path.suffix == ".parquet":
        return pd.read_parquet(path)
    return pd.read_csv(path)


# ---------- Datasets individuales ----------

def download_schedules() -> pd.DataFrame:
    url = f"{BASE}/schedules/schedules.csv"
    return _download(url, OUT_ROOT / "schedules" / "schedules.csv")


def download_team_stats(season: int) -> pd.DataFrame:
    # stats_team_week_<season>.parquet
    url = f"{BASE}/stats_team/stats_team_week_{season}.parquet"
    return _download(url, OUT_ROOT / "team_stats" / f"stats_team_week_{season}.parquet")


def download_player_stats(season: int) -> pd.DataFrame:
    url = f"{BASE}/stats_player/stats_player_week_{season}.parquet"
    return _download(url, OUT_ROOT / "player_stats" / f"stats_player_week_{season}.parquet")


def download_rosters(season: int) -> pd.DataFrame:
    url = f"{BASE}/rosters/roster_{season}.parquet"
    return _download(url, OUT_ROOT / "rosters" / f"roster_{season}.parquet")


def download_injuries(season: int) -> pd.DataFrame:
    url = f"{BASE}/injuries/injuries_{season}.csv"
    return _download(url, OUT_ROOT / "injuries" / f"injuries_{season}.csv")


def download_pbp(season: int) -> pd.DataFrame:
    """PBP es pesado (~200MB/temporada). Solo lo descargamos si el usuario lo pide."""
    url = f"{BASE}/pbp/play_by_play_{season}.parquet"
    return _download(url, OUT_ROOT / "pbp" / f"play_by_play_{season}.parquet")


def download_snap_counts(season: int) -> pd.DataFrame:
    url = f"{BASE}/snap_counts/snap_counts_{season}.parquet"
    return _download(url, OUT_ROOT / "snap_counts" / f"snap_counts_{season}.parquet")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", nargs="+", type=int, default=[2020, 2021, 2022, 2023, 2024])
    ap.add_argument("--include-pbp", action="store_true",
                    help="Descarga play-by-play (pesado; solo necesario para recalcular EPA propio).")
    args = ap.parse_args()

    print("[download_nflverse] Descargando schedules...")
    download_schedules()

    for season in tqdm(args.seasons, desc="Temporadas"):
        print(f"  -> season {season}")
        for fn in (download_team_stats, download_player_stats, download_rosters,
                   download_injuries, download_snap_counts):
            try:
                fn(season)
            except Exception as e:
                print(f"    [WARN] {fn.__name__}({season}): {e}")
        if args.include_pbp:
            try:
                download_pbp(season)
            except Exception as e:
                print(f"    [WARN] PBP {season}: {e}")

    print("[download_nflverse] Listo. Datos en", OUT_ROOT.resolve())


if __name__ == "__main__":
    main()