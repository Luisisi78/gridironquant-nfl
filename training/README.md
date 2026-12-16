# GridironQuant NFL — Pipeline de entrenamiento

## Requisitos

```bash
python -3.11 -m venv .venv
source .venv/bin/activate   # Linux/macOS
# .venv\Scripts\activate    # Windows
pip install -r training/requirements.txt
# 1. Descargar datos (públicos, sin API Key)
python -m training.preprocessing.download_nflverse --seasons 2020 2021 2022 2023 2024

# 2. (Opcional) Metadatos ESPN (venue, neutralSite)
python -m training.preprocessing.download_espn_historical --seasons 2020 2021 2022 2023 2024

# 3. Construir datasets con features anti-leakage
python -m training.preprocessing.build_dataset --seasons 2020 2021 2022 2023 2024

# 4. Backtesting walk-forward (produce backtest_predictions.parquet con métricas)
python -m training.backtesting.walk_forward

# 5. Entrenar modelos de equipo (compara Ridge/ElasticNet/XGB/LGBM)
python -m training.models.train_team_scores
python -m training.models.train_margin_total

# 6. Entrenar modelos de jugador
python -m training.models.train_player_props

# 7. Aprender pesos de ensemble (stacking sobre OOF)
python -m training.models.ensemble

# 8. Exportar a ONNX + manifest con reliability real
python -m training.export.export_onnx
```
