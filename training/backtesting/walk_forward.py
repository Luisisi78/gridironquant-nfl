"""
Validación walk-forward cronológica por temporada.

Esquema:
    - Entrenamiento: temporadas [t0..t-1]
    - Validación:    temporada t (para calibración y early stopping)
    - Test:          temporada t+1

Se repite para t = 2021, 2022, 2023 → predicciones out-of-sample para
2022, 2023, 2024. NUNCA entrena con datos posteriores al kickoff del partido
predicho.

Genera:
    training/data/backtest_predictions.parquet
      columnas: season, week, home_team, away_team, home_score, away_score,
                pred_home_score, pred_away_score, pred_margin, pred_total,
                pred_home_win_prob, actual_home_win,
                elo_pred_margin, elo_pred_home_win_prob, spread_line, total_line
"""

from pathlib import Path
from typing import Callable, Dict, List, Tuple

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge

from ..evaluation.metrics import summarize_classification, summarize_regression
from ..preprocessing.features import feature_columns

DATA = Path("training/data")


def _prepare_xy(df: pd.DataFrame, target: str) -> Tuple[np.ndarray, np.ndarray]:
    cols = [c for c in feature_columns() if c in df.columns]
    X = df[cols].fillna(0).to_numpy(dtype=np.float32)
    y = df[target].to_numpy(dtype=np.float32)
    return X, y


def _fit_ridge(df_train: pd.DataFrame, target: str, alpha: float = 1.0) -> Ridge:
    X, y = _prepare_xy(df_train, target)
    return Ridge(alpha=alpha).fit(X, y)


def _predict(model: Ridge, df: pd.DataFrame) -> np.ndarray:
    cols = [c for c in feature_columns() if c in df.columns]
    X = df[cols].fillna(0).to_numpy(dtype=np.float32)
    return model.predict(X)


def _elo_baseline(df: pd.DataFrame) -> Tuple[np.ndarray, np.ndarray]:
    """Predicción Elo pura: margin = diff_elo / 25, prob = sigmoide."""
    margin = df["diff_elo"].fillna(0).to_numpy(dtype=np.float32) / 25.0
    p = 1.0 / (1.0 + np.exp(-margin / 6.5))
    return margin, p


def run_walk_forward(
    master: pd.DataFrame,
    min_train_seasons: int = 2,
) -> pd.DataFrame:
    """Ejecuta walk-forward sobre `master` (una fila por partido)."""
    master = master.copy().sort_values(["season", "week"]).reset_index(drop=True)
    seasons = sorted(master["season"].unique())
    if len(seasons) < min_train_seasons + 1:
        raise SystemExit(
            f"Se necesitan al menos {min_train_seasons + 1} temporadas; hay {len(seasons)}"
        )

    all_rows: List[pd.DataFrame] = []

    for i, test_season in enumerate(seasons[min_train_seasons:], start=min_train_seasons):
        train_seasons = seasons[: i - 1]          # excluye val_season
        val_season = seasons[i - 1]
        test_season = seasons[i]

        df_train = master[master["season"].isin(train_seasons)]
        df_val = master[master["season"] == val_season]
        df_test = master[master["season"] == test_season]

        if len(df_train) < 50 or len(df_test) < 20:
            print(f"[skip] {test_season}: datos insuficientes")
            continue

        # Modelos por target
        m_home = _fit_ridge(df_train, "home_score")
        m_away = _fit_ridge(df_train, "away_score")
        m_margin = _fit_ridge(df_train, "margin")
        m_total = _fit_ridge(df_train, "total")

        # Predicciones de test
        pred_home = _predict(m_home, df_test)
        pred_away = _predict(m_away, df_test)
        pred_margin = _predict(m_margin, df_test)
        pred_total = _predict(m_total, df_test)

        # Probabilidad derivada del margen con sigma empírica del entrenamiento
        train_margins = df_train["margin"].to_numpy()
        sigma_train = float(np.std(train_margins)) if len(train_margins) > 10 else 13.5

        from scipy.stats import norm
        pred_home_win_prob = norm.cdf(pred_margin / (sigma_train * np.sqrt(2)))

        elo_margin, elo_prob = _elo_baseline(df_test)

        out = df_test[[
            "season", "week", "home_team", "away_team",
            "home_score", "away_score", "spread_line", "total_line"
        ]].copy()
        out["pred_home_score"] = pred_home
        out["pred_away_score"] = pred_away
        out["pred_margin"] = pred_margin
        out["pred_total"] = pred_total
        out["pred_home_win_prob"] = pred_home_win_prob
        out["actual_home_win"] = (df_test["home_score"] > df_test["away_score"]).astype(int)
        out["elo_pred_margin"] = elo_margin
        out["elo_pred_home_win_prob"] = elo_prob
        all_rows.append(out)

    if not all_rows:
        raise SystemExit("Walk-forward no produjo predicciones.")

    result = pd.concat(all_rows, ignore_index=True)

    # Guardar
    out_path = DATA / "backtest_predictions.parquet"
    result.to_parquet(out_path, index=False)
    print(f"[walk_forward] predicciones out-of-sample -> {out_path}")

    # Reporte de métricas
    print("\n=== Métricas de backtesting out-of-sample ===")
    reg = summarize_regression(result["pred_margin"], result["margin"] if "margin" in result else (result["home_score"] - result["away_score"]))
    print(f"Margen MAE={reg['mae']:.2f} RMSE={reg['rmse']:.2f}")
    actual_margin = (result["home_score"] - result["away_score"]).to_numpy()
    actual_total = (result["home_score"] + result["away_score"]).to_numpy()
    reg_m = summarize_regression(actual_margin, result["pred_margin"].to_numpy())
    reg_t = summarize_regression(actual_total, result["pred_total"].to_numpy())
    reg_elo = summarize_regression(actual_margin, result["elo_pred_margin"].to_numpy())
    print(f"Modelo  -> margin MAE={reg_m['mae']:.2f}, total MAE={reg_t['mae']:.2f}")
    print(f"Elo base-> margin MAE={reg_elo['mae']:.2f}")

    cls = summarize_classification(
        result["pred_home_win_prob"].to_numpy(),
        result["actual_home_win"].to_numpy(),
    )
    cls_elo = summarize_classification(
        result["elo_pred_home_win_prob"].to_numpy(),
        result["actual_home_win"].to_numpy(),
    )
    print(f"Modelo  -> Brier={cls['brier_score']:.4f} LL={cls['log_loss']:.4f} ECE={cls['ece']:.4f}")
    print(f"Elo base-> Brier={cls_elo['brier_score']:.4f} LL={cls_elo['log_loss']:.4f} ECE={cls_elo['ece']:.4f}")

    # Comparación con la línea de cierre (si existe)
    has_line = result["spread_line"].notna().any()
    if has_line:
        actual_home_margin = (result["home_score"] - result["away_score"]).to_numpy()
        # `spread_line` es negativo si home es favorito (convención nflverse)
        market_margin = -result["spread_line"].fillna(0).to_numpy()
        mask = result["spread_line"].notna().to_numpy()
        if mask.sum() > 0:
            reg_mkt = summarize_regression(actual_home_margin[mask], market_margin[mask])
            print(f"Mercado -> margin MAE={reg_mkt['mae']:.2f} (n={mask.sum()})")

    return result


def main() -> None:
    master_path = DATA / "master_dataset.parquet"
    if not master_path.exists():
        raise SystemExit("Ejecuta primero: python -m training.preprocessing.build_dataset")
    master = pd.read_parquet(master_path)
    run_walk_forward(master)


if __name__ == "__main__":
    main()