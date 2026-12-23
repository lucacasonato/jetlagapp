#!/bin/sh
# SPK-S7: builds the spike page into the iOS shell, installs it on a simulator
# and collects both reports from the device log.
# Usage: run-ios.sh <simulator-udid> <out-dir>
# The simulator must be booted. Writes <out-dir>/ios-auto.json and
# <out-dir>/ios-polyfill.json.
set -eu
udid=$1
out=$2
root="$(cd "$(dirname "$0")/../.." && pwd)"
dd="${DERIVED:-/tmp/spk-s7-dd}"
mkdir -p "$out"

"$root/node_modules/.bin/vite" build --config "$root/spikes/s7/vite.config.mjs"
cd "$root/apps/native"
pnpm exec cap sync ios
rm -rf "$root/apps/ios/App/App/public"/*
cp -R "$root/spikes/s7/dist/." "$root/apps/ios/App/App/public/"

xcodebuild -project ../ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination "id=$udid" -derivedDataPath "$dd" \
  CODE_SIGNING_ALLOWED=NO build > "$out/ios-build.log" 2>&1 ||
  { grep "error:" "$out/ios-build.log"; exit 1; }
xcrun simctl install "$udid" "$dd/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl terminate "$udid" dev.lcas.jetlagapp 2>/dev/null || true

# `--console-pty` (line-buffered) forwards the page's console.log (Capacitor prints it to stdout).
xcrun simctl launch --console-pty "$udid" dev.lcas.jetlagapp > "$out/ios.log" 2>&1 &
logpid=$!
trap 'kill $logpid 2>/dev/null || true; xcrun simctl terminate "$udid" dev.lcas.jetlagapp 2>/dev/null || true' EXIT

i=0
while [ $i -lt 120 ]; do
  grep -q 'S7DONE|[a-z]\|S7ERROR|[a-z]' "$out/ios.log" && break
  sleep 1
  i=$((i + 1))
done
sleep 1
xcrun simctl io "$udid" screenshot "$out/ios.png" 2>/dev/null || true
deno run --allow-read --allow-write "$root/spikes/s7/src/extract.ts" "$out/ios.log" "$out/ios"
