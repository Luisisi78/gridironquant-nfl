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


## GQ-CAVM-DB (trained challenger integration)

The trained database model is bundled at `public/models/cavm_db.json` and evaluated
locally in the app by `src/engine/cavmDb.ts` (no Python runtime required on Android).
It ports the fitted scikit-learn HistGradientBoosting trees, median imputer and
missing-value indicators. The exported tree evaluator was checked against the
original sklearn pipeline on 30 synthetic feature rows (maximum absolute parity
error: 0.0).

The model is exposed in **Predicciones por modelo** as `gq_cavm_db`. It is
intentionally NOT blended into the production ensemble yet: the app currently
has season-level ESPN aggregates and roster availability, while the trained
model expects historical L4/L8 team form, player-game statistics, snap history,
QB-specific history and additional context. Available ESPN values are passed
as explicitly documented season-to-date proxies; unavailable variables are
imputed with training medians and accompanied by missingness indicators.
The report displays feature coverage so that the challenger cannot be mistaken
for a fully populated input run. Promote it into the ensemble only after a
same-game, same-cutoff walk-forward comparison against Elo, ONNX and the
current ensemble.
