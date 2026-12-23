#!/bin/sh
# Runs probe/index.html in the iOS shell and writes its JSON to <out>.
# Usage: probe/run-ios.sh <booted-simulator-udid> <out.json>
set -eu
udid=$1
out=$2
root="$(cd "$(dirname "$0")/../../.." && pwd)"
dd="${DERIVED:-/tmp/spk-s7-dd}"

cd "$root/apps/native"
pnpm exec cap sync ios > /dev/null
rm -rf "$root/apps/ios/App/App/public"/*
cp "$root/spikes/s7/probe/index.html" "$root/apps/ios/App/App/public/index.html"
xcodebuild -project ../ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination "id=$udid" -derivedDataPath "$dd" \
  CODE_SIGNING_ALLOWED=NO build > /tmp/s7/probe-build.log 2>&1 ||
  { grep "error:" /tmp/s7/probe-build.log; exit 1; }
xcrun simctl install "$udid" "$dd/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl terminate "$udid" dev.lcas.jetlagapp 2>/dev/null || true
xcrun simctl launch --console-pty "$udid" dev.lcas.jetlagapp > /tmp/s7/probe.log 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; xcrun simctl terminate "$udid" dev.lcas.jetlagapp 2>/dev/null || true' EXIT
i=0
while [ $i -lt 60 ]; do
  grep -q 'S7PROBEDONE' /tmp/s7/probe.log && break
  sleep 1
  i=$((i + 1))
done
sed -n 's/.*S7PROBE|[0-9]*|\([A-Za-z0-9+\/=]*\).*/\1/p' /tmp/s7/probe.log |
  tr -d '\r\n' | base64 -d > "$out"
