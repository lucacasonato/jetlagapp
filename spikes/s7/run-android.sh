#!/bin/sh
# SPK-S7: builds the spike page into the Android shell, installs it on an
# emulator and collects both reports from logcat.
# Usage: run-android.sh <adb-serial> <out-dir>
# Writes <out-dir>/android-auto.json and <out-dir>/android-polyfill.json.
set -eu
serial=$1
out=$2
root="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$out"
if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/Library/Android/sdk" ]; then
  ANDROID_HOME="$HOME/Library/Android/sdk"
  export ANDROID_HOME
fi

"$root/node_modules/.bin/vite" build --config "$root/spikes/s7/vite.config.mjs"
cd "$root/apps/native"
pnpm exec cap sync android
assets="$root/apps/android/app/src/main/assets/public"
rm -rf "$assets"/*
cp -R "$root/spikes/s7/dist/." "$assets/"

cd "$root/apps/android"
./gradlew assembleDebug > "$out/android-build.log" 2>&1 ||
  { tail -30 "$out/android-build.log"; exit 1; }
apk="$(find app/build/outputs/apk/debug -name '*.apk' | head -1)"
adb -s "$serial" install -r "$apk"
adb -s "$serial" shell am force-stop dev.lcas.jetlagapp
adb -s "$serial" logcat -G 16M
adb -s "$serial" logcat -c
adb -s "$serial" shell dumpsys webviewupdate | grep "Current WebView package" > "$out/android-webview.txt"
adb -s "$serial" logcat -v raw Capacitor/Console:V '*:S' > "$out/android.log" 2>&1 &
logpid=$!
trap 'kill $logpid 2>/dev/null || true; adb -s "$serial" shell am force-stop dev.lcas.jetlagapp' EXIT
adb -s "$serial" shell monkey -p dev.lcas.jetlagapp -c android.intent.category.LAUNCHER 1 > /dev/null

i=0
while [ $i -lt 180 ]; do
  grep -q 'S7DONE|[a-z]\|S7ERROR|[a-z]' "$out/android.log" && break
  sleep 1
  i=$((i + 1))
done
sleep 1
adb -s "$serial" exec-out screencap -p > "$out/android.png" 2>/dev/null || true
deno run --allow-read --allow-write "$root/spikes/s7/src/extract.ts" "$out/android.log" "$out/android"
