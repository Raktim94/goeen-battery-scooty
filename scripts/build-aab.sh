#!/usr/bin/env bash
# Builds a signed Android App Bundle (.aab) for Google Play.
# Secrets live OUTSIDE the repo: ~/.scooter-bms-upload.jks and ~/.scooter-bms-keystore-pass (never echoed).
set -euo pipefail
cd "$(dirname "$0")/.."

JDK21="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
if [ -x "$JDK21/bin/java" ]; then export JAVA_HOME="$JDK21"; fi
export PATH="$JAVA_HOME/bin:$PATH"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

KS="$HOME/.scooter-bms-upload.jks"
PASSFILE="$HOME/.scooter-bms-keystore-pass"
if [ ! -f "$KS" ]; then
  echo "Creating a new upload key at $KS (back it up: Play needs the same key for every update)."
  umask 077
  head -c 24 /dev/urandom | base64 | tr -d '/+=\n' > "$PASSFILE"
  keytool -genkeypair -v -keystore "$KS" -alias upload -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$(cat "$PASSFILE")" -keypass "$(cat "$PASSFILE")" \
    -dname "CN=Scooter BMS Monitor, O=Raktim Ranjit, C=IN" >/dev/null 2>&1
fi
export SBMS_KEYSTORE="$KS" SBMS_STORE_PASS="$(cat "$PASSFILE")" SBMS_KEY_ALIAS=upload

npm run build
npx cap sync android
(cd android && ./gradlew --no-daemon bundleRelease assembleRelease)

OUT="android/app/build/outputs/bundle/release/app-release.aab"
mkdir -p release
cp "$OUT" release/scooter-bms-monitor.aab
cp android/app/build/outputs/apk/release/app-release.apk release/scooter-bms-monitor.apk
echo "Installable APK (sideload): $(pwd)/release/scooter-bms-monitor.apk"
echo "Signed bundle: $(pwd)/release/scooter-bms-monitor.aab"
