#!/usr/bin/env bash
# Builds a debug-signed, installable APK without Gradle.
# Needs JDK 17 and Android SDK build-tools + platform android-35 (see ANDROID_SDK / JAVA_HOME below).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

JAVA_HOME="${JAVA_HOME:-/tmp/atools/jdk-17.0.21.1+2}"
ANDROID_SDK="${ANDROID_SDK:-/tmp/atools/android-sdk}"
BUILD_TOOLS="$ANDROID_SDK/build-tools/35.0.0"
ANDROID_JAR="$ANDROID_SDK/platforms/android-35/android.jar"
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

if [ ! -x "$BUILD_TOOLS/aapt2" ] || [ ! -f "$ANDROID_JAR" ]; then
  echo "Android SDK not found. Set ANDROID_SDK and JAVA_HOME." >&2
  exit 1
fi

APP="app/src/main"
OUT="${1:-IstanbulOffline.apk}"
BUILD="$ROOT/build/apk"
rm -rf "$BUILD"
mkdir -p "$BUILD/classes" "$BUILD/dex" "$BUILD/res"

echo "[1/7] Compiling resources"
"$BUILD_TOOLS/aapt2" compile --dir "$APP/res" -o "$BUILD/res.zip"

echo "[2/7] Linking manifest, resources and assets"
# Keep already-compressed files stored as-is (PMTiles needs raw random-access offsets).
"$BUILD_TOOLS/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest "$APP/AndroidManifest.xml" \
  -A "$APP/assets" \
  -0 .pmtiles -0 .gz -0 .pbf -0 .woff2 -0 .png -0 .webp -0 .jpg \
  --java "$BUILD/gen" \
  --min-sdk-version 26 --target-sdk-version 34 \
  -o "$BUILD/base.apk" \
  "$BUILD/res.zip"

echo "[3/7] Compiling Java"
find "$APP/java" -name '*.java' > "$BUILD/sources.txt"
if [ -d "$BUILD/gen" ]; then find "$BUILD/gen" -name '*.java' >> "$BUILD/sources.txt"; fi
javac -source 8 -target 8 -encoding UTF-8 -Xlint:-options \
  -bootclasspath "$ANDROID_JAR" -classpath "$ANDROID_JAR" \
  -d "$BUILD/classes" @"$BUILD/sources.txt"

echo "[4/7] Converting bytecode to DEX"
find "$BUILD/classes" -name '*.class' > "$BUILD/classes.txt"
"$BUILD_TOOLS/d8" --lib "$ANDROID_JAR" --min-api 26 --release --output "$BUILD/dex" @"$BUILD/classes.txt"

echo "[5/7] Adding DEX to the APK"
(cd "$BUILD/dex" && zip -q -j "$BUILD/base.apk" classes.dex)

echo "[6/7] Aligning"
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD/base.apk" "$BUILD/aligned.apk"

echo "[7/7] Signing (debug key)"
KEYSTORE="$ROOT/build/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -alias androiddebugkey \
    -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android \
  --out "$OUT" "$BUILD/aligned.apk"
"$BUILD_TOOLS/apksigner" verify --verbose "$OUT"
echo "Built $OUT ($(du -h "$OUT" | cut -f1))"
