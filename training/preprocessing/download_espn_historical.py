"""
Backfill histórico de ESPN para metadatos no disponibles en nflverse:
  - venue (estadio) y ciudad
  - neutralSite flag
  - injuries más recientes (los de nflverse pueden ir con lag)

ESPN es público y sin API Key. Usamos los endpoints del scoreboard por fecha:
    https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=YYYYMMDD

Los partidos históricos se buscan por fecha de `schedules.csv`. Con el
`event_id` de ESPN se descarga el summary para obtener venue y flags.

Se cachea en `training/data/espn/events_<season>.json` para no repetir.
"""

import argparse
import json
import time
from pathlib import Path
from typing import List

import pandas as pd
import requests
from tqdm import tqdm

ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl"
OUT = Path("training/data/espn")
SCHEDULES_PATH = Path("training/data/schedules/schedules.csv")


def _scoreboard(date_yyyymmdd: str) -> dict:
    url = f"{ESPN_BASE}/scoreboard?dates={date_yyyymmdd}"
    r = requests.get(url, timeout=30)
    r.raise_for_status()
    return r.json()


def _summary(event_id: str) -> dict:
    url = f"{ESPN_BASE}/summary?event={event_id}"
    r = requests.get(url, timeout=30)
    r.raise_for_status()
    return r.json()


def fetch_season(season: int, schedules: pd.DataFrame) -> List[dict]:
    """Devuelve lista de partidos con venue/neutralSite/kickoff."""
    season_games = schedules[schedules["season"] == season].copy()
    season_games = season_games[season_games["game_type"] == "REG"]
    dates = sorted(set(pd.to_datetime(season_games["gameday"]).dt.strftime("%Y%m%d")))
    out: List[dict] = []
    for d in tqdm(dates, desc=f"ESPN {season}"):
        try:
            sb = _scoreboard(d)
        except Exception as e:
            print(f"  [WARN] scoreboard {d}: {e}")
            continue
        for ev in sb.get("events", []):
            comp = (ev.get("competitions") or [{}])[0]
            venue = comp.get("venue") or {}
            out.append({
                "espn_event_id": ev.get("id"),
                "espn_date": ev.get("date"),
                "espn_name": ev.get("shortName") or ev.get("name"),
                "venue_full_name": venue.get("fullName"),
                "venue_city": (venue.get("address") or {}).get("city"),
                "neutral_site": bool(comp.get("neutralSite", False)),
            })
        time.sleep(0.15)  # rate limiting suave
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seasons", nargs="+", type=int, default=[2020, 2021, 2022, 2023, 2024])
    args = ap.parse_args()

    if not SCHEDULES_PATH.exists():
        raise SystemExit(
            "Falta training/data/schedules/schedules.csv. "
            "Ejecuta primero: python -m training.preprocessing.download_nflverse"
        )
    schedules = pd.read_csv(SCHEDULES_PATH)
    OUT.mkdir(parents=True, exist_ok=True)

    for season in args.seasons:
        dest = OUT / f"events_{season}.json"
        if dest.exists():
            print(f"[skip] {dest} ya existe")
            continue
        events = fetch_season(season, schedules)
        dest.write_text(json.dumps(events, indent=2))
        print(f"[ok] {dest} ({len(events)} eventos)")

    # Construimos un CSV índice con venue por (season, week, home, away)
    all_events: List[dict] = []
    for season in args.seasons:
        p = OUT / f"events_{season}.json"
        if p.exists():
            for e in json.loads(p.read_text()):
                e["season"] = season
                all_events.append(e)
    if all_events:
        pd.DataFrame(all_events).to_csv(OUT / "events_index.csv", index=False)
        print(f"[ok] índice en {OUT / 'events_index.csv'}")


if __name__ == "__main__":
    main()