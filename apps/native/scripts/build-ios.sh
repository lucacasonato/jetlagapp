#!/bin/sh
# Builds the iOS shell for the simulator, unsigned. Debug and Release by default.
# Usage: build-ios.sh [Debug|Release ...]
set -eu

cd "$(dirname "$0")/.."
pnpm exec vite build
pnpm exec cap sync ios

[ "$#" -gt 0 ] || set -- Debug Release
for configuration in "$@"; do
  xcodebuild \
    -project ../ios/App/App.xcodeproj \
    -scheme App \
    -configuration "$configuration" \
    -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath ../ios/build \
    CODE_SIGNING_ALLOWED=NO \
    build
done
