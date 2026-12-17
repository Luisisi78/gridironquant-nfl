# GridironQuant NFL

Aplicación Android de predicción de partidos de la NFL con modelos estadísticos,
Machine Learning y simulaciones Monte Carlo, **entrenada sobre datos históricos reales**
de `nflverse` y `ESPN` (sin API Keys), con inferencia local mediante ONNX Runtime Web.

> **Filosofía del proyecto**: la precisión predictiva tiene prioridad sobre
> la cantidad de funcionalidades. No se inventan estadísticas, no se usan
> porcentajes arbitrarios en el ensemble, y las probabilidades mostradas
> provienen de modelos calibrados con backtesting walk-forward. Si un modelo
> no supera el baseline (Elo), se reporta honestamente en la UI.

---

## Arquitectura


---

## Requisitos

- **Node.js 20+**
- **Java 17 (JDK)** — para compilar Android
- **Android SDK** (API 34) — para compilar APK
- **Python 3.11+** — para reentrenar modelos (opcional)

---

## Instalación y desarrollo web

```bash
git clone https://github.com/<tu-usuario>/gridironquant-nfl.git
cd gridironquant-nfl
npm install
npm run dev
# http://localhost:5173
```

```bash
python -3.11 -m venv .venv
source .venv/bin/activate          # Linux/macOS
# .venv\Scripts\activate           # Windows
pip install -r training/requirements.txt

python -m training.preprocessing.download_nflverse --seasons 2020 2021 2022 2023 2024
python -m training.preprocessing.build_dataset     --seasons 2020 2021 2022 2023 2024
python -m training.backtesting.walk_forward
python -m training.models.train_team_scores
python -m training.models.train_margin_total
python -m training.models.train_player_props
python -m training.models.ensemble
python -m training.export.export_onnx
```

```bash
# 1. Compilar React
npm run build

# 2. Añadir plataforma Android (solo primera vez)
npx cap add android

# 3. Sincronizar
npx cap sync android

# 4. Compilar APK (debug)
cd android
./gradlew assembleDebug
# APK en: android/app/build/outputs/apk/debug/app-debug.apk
```

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

```bash
git init
git remote add origin https://github.com/<tu-usuario>/gridironquant-nfl.git
git add .
git commit -m "Initial commit"
git branch -M main
git push -u origin main
```

```bash
git tag v1.0.0
git push origin v1.0.0
```

Actions → Train Models → Run workflow
Seasons: 2021 2022 2023 2024

```bash
git log public/models/manifest.json
git revert <commit-mal>
```

gridironquant-nfl/
├── .github/workflows/        CI: tests, build APK, training
├── android/                  Proyecto Android (Gradle 8.5, Java 17, SDK 34)
├── public/models/            *.onnx + manifest.json (embebidos en APK)
├── src/
│   ├── components/           UI reutilizable
│   ├── screens/              4 pantallas principales
│   ├── services/             ESPN, Open-Meteo, nflverse, caché
│   ├── engine/               Elo, eficiencia, ONNX, ensemble, MC, calibración
│   ├── database/             SQLite (historial, resultados)
│   └── types/                Tipos TS compartidos
├── training/
│   ├── preprocessing/        Descarga nflverse + features anti-leakage
│   ├── models/               Ridge, ElasticNet, XGBoost, LightGBM
│   ├── backtesting/          Walk-forward cronológico
│   ├── evaluation/           Brier, LogLoss, ECE, MAE, Platt, Isotonic
│   └── export/               ONNX + manifest con reliability real
├── tests/                    Vitest (Elo, MC, ensemble, calibración)
├── package.json
├── capacitor.config.ts
├── vite.config.ts
└── tsconfig.json


## Auditoría y cambios de precisión (revisión 2026-12)

Esta revisión corrige el pipeline de evaluación y evita que variables ausentes
se conviertan en señales artificiales:

- `walk_forward.py` selecciona la regularización con una temporada de validación,
  reentrena con todas las temporadas anteriores al test y mantiene la temporada
  de test completamente fuera del ajuste.
- Ridge usa `StandardScaler` dentro del pipeline; la escala de variables como Elo,
  EPA y días de descanso ya no compite en unidades incompatibles.
- La probabilidad de victoria se deriva de la desviación de los errores de
  validación del margen, no de la desviación del margen histórico bruto.
- Los días de descanso se calculan con fechas reales del calendario, incluyendo
  el cruce de temporadas.
- La próxima generación de modelos deja de incluir success rate, third down y
  red zone cuando el dataset de origen no los proporciona. No se rellenan con
  ceros ni con valores promedio inventados.

**Importante:** los archivos ONNX ya incluidos no se modifican ni se declaran
reentrenados por esta revisión. Para que las correcciones del pipeline impacten
las predicciones de la app, hay que reconstruir el dataset, ejecutar walk-forward,
entrenar los modelos y exportar un nuevo `manifest.json`/ONNX. Las métricas
existentes describen el artefacto previo y no deben atribuirse al pipeline nuevo.

### Secuencia recomendada de reentrenamiento

```bash
python -m training.preprocessing.download_nflverse --seasons 2020 2021 2022 2023 2024
python -m training.preprocessing.build_dataset --seasons 2020 2021 2022 2023 2024
python -m training.backtesting.walk_forward
python -m training.models.train_team_scores
python -m training.models.train_margin_total
python -m training.export.export_onnx
npm test
npm run build
```

No publiques métricas nuevas hasta completar esa secuencia y revisar el reporte
OOS frente a Elo y, cuando exista línea disponible, frente al mercado.

## Player Props: validación y límites de uso

La app separa dos cosas que no deben confundirse:

- **Estimación experimental en pantalla:** las proyecciones individuales actuales todavía usan el simulador existente. No son probabilidades calibradas y no deben utilizarse para decisiones de apuesta.
- **Backtest histórico:** `public/models/player_props_validation.json` resume un experimento temporal independiente con datos de `training/data/gridironquant.db` (`fact_player_game`, `fact_snap_count`, `fact_game`). Entrena 2020–2023, ajusta calibración en 2024 y evalúa una sola temporada intacta (2025). Las features de producción y uso se desplazan una semana/juego hacia atrás; no se usan estadísticas del partido objetivo.

Para reproducirlo:

```bash
python -m pip install -r training/requirements.txt
python -m training.models.train_player_props
```

El informe muestra MAE/RMSE de regresión y Brier/LogLoss/AUC de líneas calibradas. La calibración sigmoide se ajusta solo con 2024 y se evalúa en 2025. Las líneas con una sola clase en alguno de los cortes se omiten.

**Limitaciones conocidas:** el test es una sola temporada; no hay cuotas/closing lines en esta evaluación; el cruce de snaps usa `game_id + team + nombre normalizado` y puede dejar datos faltantes. Más importante: la app aún no conecta estas features históricas lagged con el roster ESPN en vivo, por lo que el backtest no valida las proyecciones que aparecen arriba. No presentar sus métricas como rendimiento live ni como rentabilidad de apuestas. Se requiere integrar el mismo constructor de features al runtime y repetir backtest walk-forward por temporada/mercado antes de retirar la etiqueta experimental.

## Reporte IA (.txt)

Botón "⬇ Reporte IA (.txt)" en la predicción de cada partido y "⬇ Reporte IA de todos los partidos (.txt)" en la lista (partidos próximos). Genera texto plano ultracompacto (`src/services/reportExport.ts`) pensado para pegar/subir a una IA gastando pocos tokens (~2.5 KB por partido): ensemble, predicciones por modelo (incluido el challenger GQ-CAVM-DB con su cobertura), percentiles de margen, línea de mercado DraftKings vía ESPN summary, bajas O/D/Q y props p50 etiquetados como experimentales/no calibrados. En Android se comparte con Filesystem+Share de Capacitor; en web se descarga o se copia al portapapeles.
