#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(node -p "require('./package.json').version")"
APK_NAME="tratopolis-${VERSION}-debug.apk"
DIST_APK_DIR="$ROOT_DIR/release"
DRIVE_DIR="/home/gaizka/Google Drive/Tratopolis"

echo "==> Building web bundle & syncing Capacitor Android (v${VERSION})..."
npm run build
npx cap sync android

echo "==> Building debug APK via Gradle..."
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
(cd android && ./gradlew assembleDebug)

RAW_APK="$ROOT_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
if [[ ! -f "$RAW_APK" ]]; then
  echo "ERROR: APK no encontrada en $RAW_APK" >&2
  exit 1
fi

mkdir -p "$DIST_APK_DIR"
TARGET_APK="$DIST_APK_DIR/$APK_NAME"
cp "$RAW_APK" "$TARGET_APK"

echo "==> Verifying APK signature and package metadata..."
APKSIGNER="$(find "$ANDROID_HOME/build-tools" -name apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
if [[ -n "$APKSIGNER" ]]; then
  "$APKSIGNER" verify --verbose "$TARGET_APK"
else
  echo "WARN: apksigner no encontrado en $ANDROID_HOME/build-tools"
fi

AAPT2="$(find "$ANDROID_HOME/build-tools" -name aapt2 2>/dev/null | sort -V | tail -n 1 || true)"
if [[ -n "$AAPT2" ]]; then
  "$AAPT2" dump badging "$TARGET_APK" | grep -E '^(package:|sdkVersion:|targetSdkVersion:|uses-permission:)' || true
fi

echo "==> APK lista: $TARGET_APK"

if [[ -d "$DRIVE_DIR" ]]; then
  echo "==> Detectado directorio de entrega: $DRIVE_DIR"
  rm -f "$DRIVE_DIR"/tratopolis-*.apk
  cp "$TARGET_APK" "$DRIVE_DIR/$APK_NAME"
  echo "==> Entregada y sustituida en: $DRIVE_DIR/$APK_NAME"
fi
