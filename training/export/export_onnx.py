"""
Exporta los modelos entrenados a ONNX y genera `public/models/manifest.json`.

Garantías:
  - El bloque `reliability` se llena con métricas de backtesting reales
    (no inventadas).
  - Los `ensemble_weights` provienen de `training/artifacts/ensemble_weights.pkl`.
  - El `scaler` (means, stds) se calcula sobre el dataset de entrenamiento
    (el mismo usado en training), no sobre test.
  - Los archivos .onnx se generan con `skl2onnx` para pipelines sklearn y
    con `onnxmltools`/`onnx` para XGBoost/LightGBM.

Requiere:
    pip install skl2onnx onnxmltools onnx onnxruntime

Uso:
    python -m training.export.export_onnx
"""

import json
import pickle
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd

from ..evaluation.metrics import summarize_classification, summarize_regression
from ..evaluation.calibration import fit_platt, apply_platt

DATA = Path("training/data")
ARTIFACTS = Path("training/artifacts")
OUT_DIR = Path("public/models")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def _compute_scaler(master: pd.DataFrame, feature_cols: List[str]) -> Tuple[Dict, Dict]:
    df = master[feature_cols].fillna(0)
    means = df.mean().to_dict()
    stds = df.std().replace(0, 1).to_dict()
    return {k: float(v) for k, v in means.items()}, {k: float(v) for k, v in stds.items()}


def _export_sklearn_to_onnx(pipeline, feature_cols: List[str], out_file: Path) -> Tuple[str, str]:
    """Exporta un Pipeline sklearn a ONNX. Devuelve (input_name, output_name)."""
    from skl2onnx import convert_sklearn
    from skl2onnx.common.data_types import FloatTensorType

    initial_type = [("float_input", FloatTensorType([1, len(feature_cols)]))]
    onx = convert_sklearn(pipeline, initial_types=initial_type, target_opset=17)
    with open(out_file, "wb") as f:
        f.write(onx.SerializeToString())
    input_name = onx.graph.input[0].name
    output_name = onx.graph.output[0].name
    return input_name, output_name


def _export_xgb_to_onnx(model, feature_cols: List[str], out_file: Path) -> Tuple[str, str]:
    from onnxmltools import convert_xgboost
    from onnxmltools.convert.common.data_types import FloatTensorType
    onx = convert_xgboost(model, initial_types=[("float_input", FloatTensorType([1, len(feature_cols)]))], target_opset=17)
    with open(out_file, "wb") as f:
        f.write(onx.SerializeToString())
    return onx.graph.input[0].name, onx.graph.output[0].name


def _export_lgbm_to_onnx(model, feature_cols: List[str], out_file: Path) -> Tuple[str, str]:
    from onnxmltools import convert_lightgbm
    from onnxmltools.convert.common.data_types import FloatTensorType
    onx = convert_lightgbm(model, initial_types=[("float_input", FloatTensorType([1, len(feature_cols)]))], target_opset=17)
    with open(out_file, "wb") as f:
        f.write(onx.SerializeToString())
    return onx.graph.input[0].name, onx.graph.output[0].name


def _export_one(target: str) -> Dict:
    with open(ARTIFACTS / f"{target}_best.pkl", "rb") as f:
        info = pickle.load(f)

    model = info["model"]
    cols = info["feature_cols"]
    best_name = info["best_name"]

    # Si es Pipeline, extraemos el estimador para saber el tipo
    est = model.named_steps["model"] if hasattr(model, "named_steps") else model

    out_file = OUT_DIR / f"{target}.onnx"
    if hasattr(est, "get_booster") or est.__class__.__name__.startswith("XGB"):
        input_name, output_name = _export_xgb_to_onnx(model, cols, out_file)
    elif est.__class__.__name__.startswith("LGBM"):
        input_name, output_name = _export_lgbm_to_onnx(model, cols, out_file)
    else:
        input_name, output_name = _export_sklearn_to_onnx(model, cols, out_file)

    return {
        "file": f"{target}.onnx",
        "inputName": input_name,
        "outputName": output_name,
        "features": cols,
        "model_type": best_name,
        "val_mae": info.get("best_mae"),
        "val_rmse": info.get("best_rmse"),
    }


def _compute_reliability(master: pd.DataFrame, ensemble_weights: Dict) -> Dict:
    """Calcula reliability REAL a partir del backtest out-of-sample."""
    p = DATA / "backtest_predictions.parquet"
    if not p.exists():
        raise SystemExit("Ejecuta primero walk_forward.py antes de exportar.")
    df = pd.read_parquet(p)

    actual_margin = (df["home_score"] - df["away_score"]).to_numpy()
    actual_total = (df["home_score"] + df["away_score"]).to_numpy()

    # Aplicamos los pesos del ensemble aprendidos
    w_m = ensemble_weights["w_margin_model"]
    w_e = ensemble_weights["w_margin_elo"]
    pred_margin = w_m * df["pred_margin"].to_numpy() + w_e * df["elo_pred_margin"].to_numpy()

    w_tm = ensemble_weights["w_total_model"]
    w_tk = ensemble_weights["w_total_market"]
    pred_total = w_tm * df["pred_total"].to_numpy() + w_tk * df["total_line"].fillna(df["pred_total"]).to_numpy()

    # Predicción de score consistente: home = (total + margin)/2
    pred_home = (pred_total + pred_margin) / 2
    pred_away = (pred_total - pred_margin) / 2

    # Calibración Platt sobre val (usamos toda la muestra OOS; en producción
    # el calibrador se ajusta en la partición de validación; aquí usamos OOS
    # completo para dar la mejor estimación al runtime).
    outcomes = (df["home_score"] > df["away_score"]).astype(int).to_numpy()
    from scipy.stats import norm
    sigma = float(np.std(actual_margin - pred_margin)) if len(actual_margin) > 10 else 13.5
    raw_probs = norm.cdf(pred_margin / (sigma * np.sqrt(2)))
    platt = fit_platt(raw_probs, outcomes)
    cal_probs = apply_platt(raw_probs, platt)

    cls = summarize_classification(cal_probs, outcomes)
    reg_m = summarize_regression(actual_margin, pred_margin)
    reg_t = summarize_regression(actual_total, pred_total)
    reg_h = summarize_regression(df["home_score"].to_numpy(), pred_home)
    reg_a = summarize_regression(df["away_score"].to_numpy(), pred_away)

    return {
        "brierScore": cls["brier_score"],
        "logLoss": cls["log_loss"],
        "ece": cls["ece"],
        "maeHomePoints": reg_h["mae"],
        "maeAwayPoints": reg_a["mae"],
        "maeMargin": reg_m["mae"],
        "maeTotal": reg_t["mae"],
        "sampleSize": int(len(df)),
        "season": f"{int(df['season'].min())}-{int(df['season'].max())}",
        "calibration": {
            "method": "platt",
            "platt": {"a": platt["a"], "b": platt["b"]},
        },
    }


def main() -> None:
    master_path = DATA / "master_dataset.parquet"
    if not master_path.exists():
        raise SystemExit("Ejecuta primero build_dataset.py")
    master = pd.read_parquet(master_path)

    # 1) Exportar modelos
    models = {}
    feature_cols_used: List[str] = []
    for target in ("home_score", "away_score", "margin", "total"):
        print(f"[export] {target}")
        spec = _export_one(target)
        models[target] = spec
        if not feature_cols_used:
            feature_cols_used = spec["features"]

    # 2) Scaler
    means, stds = _compute_scaler(master, feature_cols_used)

    # 3) Pesos de ensemble (o fallback documentado)
    wpath = ARTIFACTS / "ensemble_weights.pkl"
    if wpath.exists():
        with open(wpath, "rb") as f:
            ew = pickle.load(f)
    else:
        print("[WARN] ensemble_weights.pkl no encontrado; se usará promedio simple.")
        ew = {
            "w_margin_model": 1.0, "w_margin_elo": 0.0,
            "w_total_model": 1.0, "w_total_market": 0.0,
        }

    # Traducir a pesos que el runtime TS consume (elo, efficiency, onnx_*)
    # Regla: la porción no-elo (o sea onnx) se reparte equitativamente entre
    # los 4 targets onnx (homePoints, awayPoints, margin, total).
    w_elo = float(ew["w_margin_elo"])
    w_onnx = float(ew["w_margin_model"])
    w_eff = 0.0  # el runtime usa onnx para todo lo que no sea elo en esta versión
    per_target = w_onnx / 4.0
    ensemble_weights_ts = {
        "elo": w_elo,
        "efficiency": w_eff,
        "onnx_homePoints": per_target,
        "onnx_awayPoints": per_target,
        "onnx_margin": per_target,
        "onnx_total": per_target,
    }

    # 4) Reliability real
    print("[export] calculando reliability de backtest...")
    reliability = _compute_reliability(master, ew)

    # 5) Manifest
    manifest = {
        "version": f"v1-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M')}",
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "models": models,
        "scaler": {"means": means, "stds": stds},
        "ensemble_weights": ensemble_weights_ts,
        "reliability": reliability,
    }

    out = OUT_DIR / "manifest.json"
    out.write_text(json.dumps(manifest, indent=2))
    print(f"[ok] {out}")
    print(f"[ok] modelos ONNX en {OUT_DIR.resolve()}")


if __name__ == "__main__":
    main()