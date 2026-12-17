"""
Entrena y compara modelos para:
    - home_score
    - away_score
    - margin
    - total

Compara:
    - Ridge Regression
    - Elastic Net
    - XGBoost
    - LightGBM (si está disponible)

Selecciona el de menor MAE en validación walk-forward (no test).

Exporta cada modelo ganador a `training/artifacts/<target>_best.pkl`
para la fase de exportación ONNX.
"""

import argparse
import pickle
from pathlib import Path
from typing import Dict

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

TARGETS = ["home_score", "away_score", "margin", "total"]


def _build_model(name: str):
    if name == "ridge":
        return Pipeline([
            ("scaler", StandardScaler()),
            ("model", RidgeCV(alphas=np.logspace(-3, 3, 25))),
        ])
    if name == "elastic_net":
        return Pipeline([
            ("scaler", StandardScaler()),
            ("model", ElasticNetCV(l1_ratio=[0.1, 0.3, 0.5, 0.7, 0.9], alphas=np.logspace(-3, 1, 20), max_iter=5000)),
        ])
    if name == "xgboost" and HAS_XGB:
        return XGBRegressor(
            n_estimators=500, max_depth=5, learning_rate=0.05,
            subsample=0.8, colsample_bytree=0.8,
            reg_alpha=0.1, reg_lambda=1.0, random_state=42, n_jobs=-1,
        )
    if name == "lightgbm" and HAS_LGBM:
        return LGBMRegressor(
            n_estimators=600, max_depth=6, learning_rate=0.05,
            subsample=0.8, colsample_bytree=0.8,
            reg_alpha=0.1, reg_lambda=1.0, random_state=42, n_jobs=-1,
            verbose=-1,
        )
    return None


def _fit_and_eval(model, df_train: pd.DataFrame, df_val: pd.DataFrame, target: str) -> Dict:
    cols = [c for c in feature_columns() if c in df_train.columns]
    X_tr = df_train[cols].fillna(0).to_numpy(dtype=np.float32)
    y_tr = df_train[target].to_numpy(dtype=np.float32)
    X_v = df_val[cols].fillna(0).to_numpy(dtype=np.float32)
    y_v = df_val[target].to_numpy(dtype=np.float32)
    model.fit(X_tr, y_tr)
    pred = model.predict(X_v)
    return {"mae": mae(y_v, pred), "rmse": rmse(y_v, pred), "model": model, "cols": cols}


def select_best_for_target(df: pd.DataFrame, target: str, val_season: int) -> Dict:
    df_train = df[df["season"] < val_season]
    df_val = df[df["season"] == val_season]

    candidates = ["ridge", "elastic_net"]
    if HAS_XGB: candidates.append("xgboost")
    if HAS_LGBM: candidates.append("lightgbm")

    results = {}
    for name in candidates:
        model = _build_model(name)
        if model is None:
            continue
        try:
            r = _fit_and_eval(model, df_train, df_val, target)
            results[name] = r
            print(f"  [{target}] {name:12s} -> MAE={r['mae']:.3f} RMSE={r['rmse']:.3f}")
        except Exception as e:
            print(f"  [{target}] {name} FAILED: {e}")

    if not results:
        raise RuntimeError(f"No se pudo entrenar ningún modelo para {target}.")
    best_name = min(results, key=lambda k: results[k]["mae"])
    print(f"  [{target}] BEST en validación: {best_name} (MAE={results[best_name]['mae']:.3f})")

    # Tras elegir hiperparámetros con validation, reentrenamos el artefacto
    # final con todo el histórico disponible hasta esa temporada. La métrica
    # guardada sigue siendo la de validación, no una métrica in-sample.
    final_model = _build_model(best_name)
    cols = results[best_name]["cols"]
    fit_df = df[df["season"] <= val_season]
    X_fit = fit_df[cols].fillna(0).to_numpy(dtype=np.float32)
    y_fit = fit_df[target].to_numpy(dtype=np.float32)
    final_model.fit(X_fit, y_fit)

    return {
        "best_name": best_name,
        "best_model": final_model,
        "best_mae": results[best_name]["mae"],
        "best_rmse": results[best_name]["rmse"],
        "feature_cols": cols,
        "all": {k: {"mae": v["mae"], "rmse": v["rmse"]} for k, v in results.items()},
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--val-season", type=int, default=None,
                    help="Temporada de validación para selección de modelo (default: última -1)")
    args = ap.parse_args()

    master = pd.read_parquet(DATA / "master_dataset.parquet")
    seasons = sorted(master["season"].unique())
    val_season = args.val_season or int(seasons[-2])
    print(f"[train_team_scores] val_season = {val_season}")

    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    metadata = {}

    for target in TARGETS:
        print(f"\n=== Target: {target} ===")
        info = select_best_for_target(master, target, val_season)
        with open(ARTIFACTS / f"{target}_best.pkl", "wb") as f:
            pickle.dump({
                "model": info["best_model"],
                "feature_cols": info["feature_cols"],
                "target": target,
                "best_name": info["best_name"],
                "val_season": val_season,
            }, f)
        metadata[target] = {
            "best_name": info["best_name"],
            "best_mae": info["best_mae"],
            "best_rmse": info["best_rmse"],
            "candidates": info["all"],
        }

    with open(ARTIFACTS / "team_scores_metadata.pkl", "wb") as f:
        pickle.dump(metadata, f)
    print(f"\n[ok] modelos guardados en {ARTIFACTS.resolve()}")


if __name__ == "__main__":
    main()