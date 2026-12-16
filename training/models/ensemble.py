"""
Stacking ensemble con predicciones OUT-OF-FOLD del walk-forward.

Aprende pesos no negativos que minimizan el error en validación. Los pesos se
exportan en `manifest.json` bajo `ensemble_weights` (usados por el runtime TS).

Regla: los pesos se aprenden sobre OOF. Nunca se usan porcentajes arbitrarios.
"""

import pickle
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize

DATA = Path("training/data")
ARTIFACTS = Path("training/artifacts")


def _load_backtest_predictions() -> pd.DataFrame:
    p = DATA / "backtest_predictions.parquet"
    if not p.exists():
        raise SystemExit("Ejecuta primero walk_forward.py")
    return pd.read_parquet(p)


def _prepare_components(df: pd.DataFrame) -> dict:
    """Devuelve componentes por modelo listos para stacking."""
    actual_margin = (df["home_score"] - df["away_score"]).to_numpy()
    actual_total = (df["home_score"] + df["away_score"]).to_numpy()
    return {
        "margin": {
            "model": df["pred_margin"].to_numpy(),
            "elo": df["elo_pred_margin"].to_numpy(),
            "actual": actual_margin,
        },
        "total": {
            "model": df["pred_total"].to_numpy(),
            "market": df["total_line"].fillna(df["pred_total"]).to_numpy(),
            "actual": actual_total,
        },
    }


def _fit_weights(components: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Minimiza MSE sujeto a sum(w)=1, w>=0."""
    def loss(w):
        pred = components @ w
        return float(np.mean((pred - y) ** 2))

    n = components.shape[1]
    w0 = np.ones(n) / n
    bounds = [(0, 1)] * n
    cons = {"type": "eq", "fun": lambda w: np.sum(w) - 1}
    res = minimize(loss, w0, method="SLSQP", bounds=bounds, constraints=cons)
    return res.x


def fit_and_save_ensemble() -> None:
    df = _load_backtest_predictions()
    comp = _prepare_components(df)

    # Margen: model + elo
    m_mat = np.column_stack([comp["margin"]["model"], comp["margin"]["elo"]])
    w_margin = _fit_weights(m_mat, comp["margin"]["actual"])

    # Total: model + market
    t_mat = np.column_stack([comp["total"]["model"], comp["total"]["market"]])
    w_total = _fit_weights(t_mat, comp["total"]["actual"])

    print(f"[ensemble] pesos margen (model, elo) = {w_margin.round(3).tolist()}")
    print(f"[ensemble] pesos total  (model, mkt) = {w_total.round(3).tolist()}")

    # Pesos globales para el runtime: los reducimos a {elo, efficiency, onnx_*}.
    # El runtime recibe pesos relativos; los combinamos como:
    #   elo_weight       = w_margin[1] / (w_margin[0] + w_margin[1])
    #   efficiency/onnx  = reparto del resto según MAE relativo del backtest
    # (ver export_onnx.py para el cálculo final; aquí solo guardamos crudos)
    out = {
        "w_margin_model": float(w_margin[0]),
        "w_margin_elo": float(w_margin[1]),
        "w_total_model": float(w_total[0]),
        "w_total_market": float(w_total[1]),
        "computed_at": pd.Timestamp.utcnow().isoformat(),
        "n_samples": int(len(df)),
    }
    with open(ARTIFACTS / "ensemble_weights.pkl", "wb") as f:
        pickle.dump(out, f)
    print(f"[ok] ensemble_weights.pkl")


def main() -> None:
    fit_and_save_ensemble()


if __name__ == "__main__":
    main()