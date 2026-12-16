"""
Calibración de probabilidades: Platt Scaling e Isotonic Regression.
Se ajustan EXCLUSIVAMENTE sobre la validación (nunca sobre test).
"""

from typing import Dict

import numpy as np
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression


def fit_platt(preds: np.ndarray, outcomes: np.ndarray) -> Dict[str, float]:
    """Regresión logística 1D: logit(y) = a * logit(p) + b."""
    eps = 1e-9
    p = np.clip(preds, eps, 1 - eps)
    logit_p = np.log(p / (1 - p)).reshape(-1, 1)
    lr = LogisticRegression(C=1e6, solver="lbfgs").fit(logit_p, outcomes)
    return {"a": float(lr.coef_[0][0]), "b": float(lr.intercept_[0])}


def apply_platt(preds: np.ndarray, params: Dict[str, float]) -> np.ndarray:
    eps = 1e-9
    p = np.clip(preds, eps, 1 - eps)
    logit = np.log(p / (1 - p))
    z = params["a"] * logit + params["b"]
    return 1.0 / (1.0 + np.exp(-z))


def fit_isotonic(preds: np.ndarray, outcomes: np.ndarray) -> Dict[str, list]:
    iso = IsotonicRegression(out_of_bounds="clip").fit(preds, outcomes)
    return {
        "x": iso.X_thresholds_.tolist(),
        "y": iso.y_thresholds_.tolist(),
    }


def apply_isotonic(preds: np.ndarray, params: Dict[str, list]) -> np.ndarray:
    x = np.array(params["x"])
    y = np.array(params["y"])
    return np.interp(preds, x, y)