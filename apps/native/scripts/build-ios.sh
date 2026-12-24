#!/bin/sh
# Builds the iOS shell for the simulator. Debug and Release by default.
# It is signed ad hoc ("-", no certificate needed): an unsigned app cannot
# reach nsurlsessiond in the simulator, so background uploads fail.
# Usage: build-ios.sh [Debug|Release ...]
set -eu

cd "$(dirname "$0")/.."
pnpm exec vite build
scripts/pack-check-vendor.sh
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
    CODE_SIGN_IDENTITY=- \
    CODE_SIGNING_ALLOWED=YES \
    CODE_SIGN_STYLE=Manual \
    build
done
