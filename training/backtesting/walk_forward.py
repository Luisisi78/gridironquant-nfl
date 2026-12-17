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
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ..evaluation.metrics import summarize_classification, summarize_regression
from ..preprocessing.features import feature_columns

DATA = Path("training/data")


def _elo_baseline(df: pd.DataFrame) -> Tuple[np.ndarray, np.ndarray]:
    """Predicción Elo pura: margin = diff_elo / 25, prob = sigmoide."""
    margin = df["diff_elo"].fillna(0).to_numpy(dtype=np.float32) / 25.0
    p = 1.0 / (1.0 + np.exp(-margin / 6.5))
    return margin, p


def _fit_scaled_ridge(df_train: pd.DataFrame, target: str, alpha: float):
    cols = [c for c in feature_columns() if c in df_train.columns]
    X = df_train[cols].fillna(0).to_numpy(dtype=np.float32)
    y = df_train[target].to_numpy(dtype=np.float32)
    model = make_pipeline(StandardScaler(), Ridge(alpha=alpha))
    model.fit(X, y)
    return model, cols


def _predict_scaled(model, df: pd.DataFrame, cols: List[str]) -> np.ndarray:
    X = df[cols].fillna(0).to_numpy(dtype=np.float32)
    return model.predict(X)


def run_walk_forward(
    master: pd.DataFrame,
    min_train_seasons: int = 2,
) -> pd.DataFrame:
    """Walk-forward: tune alpha en la última temporada previa y testea en la siguiente."""
    master = master.copy().sort_values(["season", "week", "gameday"] if "gameday" in master else ["season", "week"]).reset_index(drop=True)
    seasons = sorted(master["season"].dropna().unique())
    if len(seasons) < min_train_seasons + 1:
        raise SystemExit(
            f"Se necesitan al menos {min_train_seasons + 1} temporadas; hay {len(seasons)}"
        )

    all_rows: List[pd.DataFrame] = []
    targets = ("home_score", "away_score", "margin", "total")
    alphas = (0.1, 1.0, 10.0, 100.0)

    for i in range(min_train_seasons, len(seasons)):
        test_season = seasons[i]
        val_season = seasons[i - 1]
        train_seasons = seasons[:i - 1]
        prior_seasons = seasons[:i]

        df_train = master[master["season"].isin(train_seasons)].copy()
        df_val = master[master["season"] == val_season].copy()
        df_prior = master[master["season"].isin(prior_seasons)].copy()
        df_test = master[master["season"] == test_season].copy()

        if len(df_train) < 50 or len(df_val) < 20 or len(df_test) < 20:
            print(f"[skip] {test_season}: datos insuficientes para train/validation/test")
            continue

        # La validación solo selecciona regularización. Después se reentrena con
        # todas las temporadas anteriores al test; el test nunca participa.
        selected: Dict[str, float] = {}
        validation_predictions: Dict[str, np.ndarray] = {}
        for target in targets:
            best_alpha, best_mae = None, float("inf")
            for alpha in alphas:
                candidate, cols = _fit_scaled_ridge(df_train, target, alpha)
                pred_val = _predict_scaled(candidate, df_val, cols)
                score = float(np.mean(np.abs(df_val[target].to_numpy(dtype=float) - pred_val)))
                if score < best_mae:
                    best_alpha, best_mae = alpha, score
                    validation_predictions[target] = pred_val
            selected[target] = float(best_alpha)

        fitted = {}
        test_predictions = {}
        for target in targets:
            model, cols = _fit_scaled_ridge(df_prior, target, selected[target])
            fitted[target] = model
            test_predictions[target] = _predict_scaled(model, df_test, cols)

        # Incertidumbre estimada fuera de muestra con residuales de validación
        margin_residuals = (
            df_val["margin"].to_numpy(dtype=float) -
            validation_predictions["margin"]
        )
        sigma_margin = max(4.0, float(np.std(margin_residuals, ddof=1)))

        from scipy.stats import norm
        pred_home_win_prob = norm.cdf(test_predictions["margin"] / sigma_margin)
        elo_margin, elo_prob = _elo_baseline(df_test)

        out = df_test[[
            "season", "week", "home_team", "away_team",
            "home_score", "away_score", "spread_line", "total_line"
        ]].copy()
        out["pred_home_score"] = test_predictions["home_score"]
        out["pred_away_score"] = test_predictions["away_score"]
        out["pred_margin"] = test_predictions["margin"]
        out["pred_total"] = test_predictions["total"]
        out["pred_home_win_prob"] = pred_home_win_prob
        out["actual_home_win"] = (df_test["home_score"] > df_test["away_score"]).astype(int)
        out["elo_pred_margin"] = elo_margin
        out["elo_pred_home_win_prob"] = elo_prob
        out["validation_season"] = val_season
        out["train_seasons"] = ",".join(map(str, train_seasons))
        out["selected_alpha_margin"] = selected["margin"]
        out["selected_alpha_total"] = selected["total"]
        out["validation_margin_mae"] = float(np.mean(np.abs(margin_residuals)))
        all_rows.append(out)

        print(
            f"[walk_forward] test={test_season}; train={train_seasons}; "
            f"validation={val_season}; alpha_margin={selected['margin']}"
        )

    if not all_rows:
        raise SystemExit("Walk-forward no produjo predicciones.")

    result = pd.concat(all_rows, ignore_index=True)
    out_path = DATA / "backtest_predictions.parquet"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    result.to_parquet(out_path, index=False)

    actual_margin = (result["home_score"] - result["away_score"]).to_numpy()
    actual_total = (result["home_score"] + result["away_score"]).to_numpy()
    reg_m = summarize_regression(actual_margin, result["pred_margin"].to_numpy())
    reg_t = summarize_regression(actual_total, result["pred_total"].to_numpy())
    reg_elo = summarize_regression(actual_margin, result["elo_pred_margin"].to_numpy())
    print("\n=== Métricas estrictamente out-of-sample ===")
    print(f"Modelo -> margin MAE={reg_m['mae']:.2f} RMSE={reg_m['rmse']:.2f}; total MAE={reg_t['mae']:.2f}")
    print(f"Elo    -> margin MAE={reg_elo['mae']:.2f}")
    cls = summarize_classification(result["pred_home_win_prob"].to_numpy(), result["actual_home_win"].to_numpy())
    cls_elo = summarize_classification(result["elo_pred_home_win_prob"].to_numpy(), result["actual_home_win"].to_numpy())
    print(f"Modelo -> Brier={cls['brier_score']:.4f} LL={cls['log_loss']:.4f} ECE={cls['ece']:.4f}")
    print(f"Elo    -> Brier={cls_elo['brier_score']:.4f} LL={cls_elo['log_loss']:.4f} ECE={cls_elo['ece']:.4f}")
    print(f"[ok] {len(result)} predicciones OOS guardadas en {out_path}")
    return result


def main() -> None:
    master_path = DATA / "master_dataset.parquet"
    if not master_path.exists():
        raise SystemExit("Ejecuta primero: python -m training.preprocessing.build_dataset")
    master = pd.read_parquet(master_path)
    run_walk_forward(master)


if __name__ == "__main__":
    main()
