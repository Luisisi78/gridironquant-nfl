"""
Entrena modelos para proyecciones individuales:
    - passing_yards (QB)
    - rushing_yards (RB/QB)
    - receiving_yards (WR/TE/RB)
    - receptions (WR/TE/RB)
    - carries (RB/QB)
    - touchdowns (cualquier posición ofensiva relevante)

Usa features del jugador (medias móviles de uso/producción, snap share,
target share) + features del rival (defensa pass/rush EPA).

Se usa Ridge para regularizar con muestras limitadas.
"""

import pickle
from pathlib import Path
from typing import List

import numpy as np
import pandas as pd
from sklearn.linear_model import RidgeCV
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from ..evaluation.metrics import mae

DATA = Path("training/data")
ARTIFACTS = Path("training/artifacts")


def _rolling_player_features(df: pd.DataFrame) -> pd.DataFrame:
    """Agrega medias móviles L4 de stats del jugador (shifted para anti-leakage)."""
    df = df.sort_values(["player_id", "season", "week"]).copy()
    stat_cols = [c for c in [
        "passing_yards", "rushing_yards", "receiving_yards",
        "receptions", "carries", "targets",
        "passing_tds", "rushing_tds", "receiving_tds",
        "snap_share", "target_share",
    ] if c in df.columns]

    for col in stat_cols:
        df[f"L4_{col}"] = df.groupby("player_id")[col].transform(
            lambda s: s.shift(1).rolling(4, min_periods=1).mean()
        )
        df[f"L8_{col}"] = df.groupby("player_id")[col].transform(
            lambda s: s.shift(1).rolling(8, min_periods=1).mean()
        )
    return df


PLAYER_TARGETS = {
    "QB": ["passing_yards"],
    "RB": ["rushing_yards", "receiving_yards", "receptions", "carries"],
    "WR": ["receiving_yards", "receptions"],
    "TE": ["receiving_yards", "receptions"],
}


def _feature_cols(df: pd.DataFrame) -> List[str]:
    base = [c for c in df.columns if c.startswith("L4_") or c.startswith("L8_")]
    return base


def train_and_save(df: pd.DataFrame, position: str, target: str) -> bool:
    sub = df[df["position"] == position].copy()
    sub = sub.dropna(subset=[target])
    if len(sub) < 200:
        print(f"[skip] {position}/{target}: muestra insuficiente ({len(sub)})")
        return False

    cols = _feature_cols(sub)
    if not cols:
        print(f"[skip] {position}/{target}: sin features")
        return False

    seasons = sorted(sub["season"].unique())
    if len(seasons) < 3:
        print(f"[skip] {position}/{target}: temporadas insuficientes")
        return False

    val_season = int(seasons[-2])
    train = sub[sub["season"] < val_season]
    val = sub[sub["season"] == val_season]

    model = Pipeline([
        ("scaler", StandardScaler()),
        ("model", RidgeCV(alphas=np.logspace(-2, 3, 25))),
    ])
    X_tr = train[cols].fillna(0).to_numpy(dtype=np.float32)
    y_tr = train[target].to_numpy(dtype=np.float32)
    model.fit(X_tr, y_tr)

    X_v = val[cols].fillna(0).to_numpy(dtype=np.float32)
    y_v = val[target].to_numpy(dtype=np.float32)
    pred = model.predict(X_v)
    print(f"[{position}/{target}] n_train={len(train)} n_val={len(val)} MAE={mae(y_v, pred):.2f}")

    key = f"{position}_{target}"
    with open(ARTIFACTS / f"player_{key}.pkl", "wb") as f:
        pickle.dump({
            "model": model,
            "feature_cols": cols,
            "position": position,
            "target": target,
            "mae_val": mae(y_v, pred),
            "val_season": val_season,
        }, f)
    return True


def main() -> None:
    ps_path = DATA / "player_weekly_dataset.parquet"
    if not ps_path.exists():
        raise SystemExit("Ejecuta primero build_dataset.py")
    df = pd.read_parquet(ps_path)
    df = _rolling_player_features(df)
    ARTIFACTS.mkdir(parents=True, exist_ok=True)

    # Necesitamos `position` a nivel jugador (usamos la moda por player_id)
    if "position" not in df.columns:
        raise SystemExit("player_weekly_dataset no tiene columna 'position'")

    trained = 0
    for pos, targets in PLAYER_TARGETS.items():
        for t in targets:
            if train_and_save(df, pos, t):
                trained += 1
    print(f"\n[ok] {trained} modelos de jugador entrenados")


if __name__ == "__main__":
    main()