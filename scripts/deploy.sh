#!/usr/bin/env bash
set -euo pipefail

echo "▶ 1. Instalar dependencias"
npm ci

echo "▶ 2. Tests"
npm test

echo "▶ 3. Build web"
npm run build

echo "▶ 4. Añadir Android si no existe"
[ -d android ] || npx cap add android

echo "▶ 5. Sincronizar Capacitor"
npx cap sync android

echo "▶ 6. Compilar APK"
(cd android && ./gradlew assembleDebug)

echo "✅ APK: android/app/build/outputs/apk/debug/app-debug.apk"
