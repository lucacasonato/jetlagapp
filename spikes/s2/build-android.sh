#!/bin/sh
# SPIKE S2 (throwaway). Builds the scratch app and installs it on an emulator.
#   S2_DIR=/tmp/s2 sh spikes/s2/build-android.sh <adb-serial>
# The test server must be reachable as localhost: `adb -s <serial> reverse tcp:8099 tcp:8099`.
set -eu
serial=$1
S2_DIR="${S2_DIR:-/tmp/s2}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$S2_DIR/app/android"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
cp "$HERE/android/PackSpikePlugin.java" "$HERE/android/PackWebViewClient.java" \
  "$APP/app/src/main/java/dev/lcas/jetlagapp/"
(cd "$APP" && ./gradlew assembleDebug >"$S2_DIR/gradle.log" 2>&1) ||
  { grep -E "error:|wrong" -A3 "$S2_DIR/gradle.log" | head -20; exit 1; }
adb -s "$serial" install -r "$APP/app/build/outputs/apk/debug/app-debug.apk"
