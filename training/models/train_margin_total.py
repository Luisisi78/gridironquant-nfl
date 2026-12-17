"""
Entrena modelos especializados para `margin` y `total` con
feature sets reducidos y con regularización fuerte.

A diferencia de `train_team_scores.py` (que predice home_score / away_score
por separado), aquí entrenamos directamente margin y total, lo que reduce
la varianza del ensemble (margen y total son los objetivos naturales).

Se selecciona el mejor modelo para cada uno con walk-forward.
"""

import pickle
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import RidgeCV, ElasticNetCV
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

try:
    from xgboost import XGBRegressor
    HAS_XGB = True
except ImportError:
    HAS_XGB = False

try:
    from lightgbm import LGBMRegressor
    HAS_LGBM = True
except ImportError:
    HAS_LGBM = False

from ..evaluation.metrics import mae, rmse
from ..preprocessing.features import feature_columns

DATA = Path("training/data")
ARTIFACTS = Path("training/artifacts")


def _models():
    out = {
        "ridge": Pipeline([("scaler", StandardScaler()),
                           ("model", RidgeCV(alphas=np.logspace(-3, 3, 25)))]),
        "elastic_net": Pipeline([("scaler", StandardScaler()),
                                 ("model", ElasticNetCV(l1_ratio=[0.1, 0.5, 0.9],
                                                        alphas=np.logspace(-3, 1, 20),
                                                        max_iter=5000))]),
    }
    if HAS_XGB:
        out["xgboost"] = XGBRegressor(
            n_estimators=500, max_depth=5, learning_rate=0.05,
            subsample=0.8, colsample_bytree=0.8,
            reg_alpha=0.1, reg_lambda=1.0, random_state=42, n_jobs=-1,
        )
    if HAS_LGBM:
        out["lightgbm"] = LGBMRegressor(
            n_estimators=600, max_depth=6, learning_rate=0.05,
            subsample=0.8, colsample_bytree=0.8,
            reg_alpha=0.1, reg_lambda=1.0, random_state=42, n_jobs=-1,
            verbose=-1,
        )
    return out


def _eval(model, df_train, df_val, target, cols):
    X_tr = df_train[cols].fillna(0).to_numpy(dtype=np.float32)
    y_tr = df_train[target].to_numpy(dtype=np.float32)
    X_v = df_val[cols].fillna(0).to_numpy(dtype=np.float32)
    y_v = df_val[target].to_numpy(dtype=np.float32)
    model.fit(X_tr, y_tr)
    pred = model.predict(X_v)
    return mae(y_v, pred), rmse(y_v, pred)


def train_target(master: pd.DataFrame, target: str, val_season: int):
    df_train = master[master["season"] < val_season]
    df_val = master[master["season"] == val_season]
    cols = [c for c in feature_columns() if c in df_train.columns]

    best = None
    results = {}
    for name, m in _models().items():
        try:
            mae_, rmse_ = _eval(m, df_train, df_val, target, cols)
            results[name] = {"mae": mae_, "rmse": rmse_}
            print(f"  [{target}] {name:12s} MAE={mae_:.3f} RMSE={rmse_:.3f}")
            if best is None or mae_ < best["mae"]:
                best = {"name": name, "model": m, "mae": mae_, "rmse": rmse_}
        except Exception as e:
            print(f"  [{target}] {name} FAILED: {e}")

    if best is None:
        raise RuntimeError(f"No se pudo entrenar ningún modelo para {target}.")

    # El modelo final incorpora también la temporada usada para seleccionar
    # el algoritmo; los MAE/RMSE conservados son exclusivamente de validación.
    fit_df = master[master["season"] <= val_season]
    X_fit = fit_df[cols].fillna(0).to_numpy(dtype=np.float32)
    y_fit = fit_df[target].to_numpy(dtype=np.float32)
    final_model = _models()[best["name"]]
    final_model.fit(X_fit, y_fit)
    best["model"] = final_model
    return {"best": best, "all": results, "cols": cols}


def main() -> None:
    master = pd.read_parquet(DATA / "master_dataset.parquet")
    seasons = sorted(master["season"].unique())
    val_season = int(seasons[-2])
    print(f"[train_margin_total] val_season={val_season}")
    ARTIFACTS.mkdir(parents=True, exist_ok=True)

    for target in ("margin", "total"):
        print(f"\n=== {target} ===")
        info = train_target(master, target, val_season)
        with open(ARTIFACTS / f"{target}_best.pkl", "wb") as f:
            pickle.dump({
                "model": info["best"]["model"],
                "feature_cols": info["cols"],
                "best_name": info["best"]["name"],
                "best_mae": info["best"]["mae"],
                "best_rmse": info["best"]["rmse"],
                "candidates": info["all"],
                "val_season": val_season,
            }, f)
        print(f"  BEST: {info['best']['name']} MAE={info['best']['mae']:.3f}")


if __name__ == "__main__":
    main()