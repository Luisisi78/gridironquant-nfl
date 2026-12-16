"""
Métricas de evaluación del modelo. Se usan tanto en backtesting como en
exportación de reliability al manifest.
"""

from typing import Dict

import numpy as np


def brier_score(preds: np.ndarray, outcomes: np.ndarray) -> float:
    """Brier score para clasificación binaria. Menor es mejor."""
    return float(np.mean((preds - outcomes) ** 2))


def log_loss(preds: np.ndarray, outcomes: np.ndarray) -> float:
    eps = 1e-15
    p = np.clip(preds, eps, 1 - eps)
    return float(-np.mean(outcomes * np.log(p) + (1 - outcomes) * np.log(1 - p)))


def expected_calibration_error(preds: np.ndarray, outcomes: np.ndarray, n_bins: int = 10) -> float:
    bins = np.linspace(0, 1, n_bins + 1)
    ece = 0.0
    n = len(preds)
    for i in range(n_bins):
        mask = (preds >= bins[i]) & (preds < bins[i + 1])
        if mask.sum() == 0:
            continue
        avg_p = preds[mask].mean()
        avg_y = outcomes[mask].mean()
        ece += (mask.sum() / n) * abs(avg_p - avg_y)
    return float(ece)


def mae(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.mean(np.abs(y_true - y_pred)))


def rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.sqrt(np.mean((y_true - y_pred) ** 2)))


def summarize_regression(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    return {"mae": mae(y_true, y_pred), "rmse": rmse(y_true, y_pred)}


def summarize_classification(preds: np.ndarray, outcomes: np.ndarray) -> Dict[str, float]:
    return {
        "brier_score": brier_score(preds, outcomes),
        "log_loss": log_loss(preds, outcomes),
        "ece": expected_calibration_error(preds, outcomes),
    }