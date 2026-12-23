#!/bin/sh
# SPK-S5: builds the iOS shell with the spike web page and installs it on a simulator.
# Usage: run.sh <simulator-udid> [launch args...]
set -eu
udid=$1; shift
root="$(cd "$(dirname "$0")/../.." && pwd)"
dd="${DERIVED:-/tmp/spk-s5-dd}"
cd "$root/apps/native"
pnpm exec cap sync ios
cp "$root/spikes/s5/web/index.html" "$root/apps/ios/App/App/public/index.html"
cp "$root/apps/native/node_modules/@capacitor/core/dist/capacitor.js" "$root/apps/ios/App/App/public/capacitor-core.js"
xcodebuild -project ../ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination "id=$udid" -derivedDataPath "$dd" \
  CODE_SIGNING_ALLOWED=NO build > /tmp/spk-s5-build.log 2>&1 || { grep "error:" /tmp/spk-s5-build.log; exit 1; }
xcrun simctl install "$udid" "$dd/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl terminate "$udid" dev.lcas.jetlagapp 2>/dev/null || true
xcrun simctl launch "$udid" dev.lcas.jetlagapp "$@"
