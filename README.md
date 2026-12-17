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
