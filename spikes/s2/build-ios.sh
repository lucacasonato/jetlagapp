#!/bin/sh
# SPIKE S2 (throwaway). Builds the scratch app for a simulator and installs it.
#   S2_DIR=/tmp/s2 sh spikes/s2/build-ios.sh <simulator-udid>
set -eu
udid=$1
S2_DIR="${S2_DIR:-/tmp/s2}"
APP="$S2_DIR/app"
dd="$S2_DIR/dd"
# Swift 5 mode for the spike: the plugin is not written for Swift 6 isolation.
xcodebuild -project "$APP/ios/App/App.xcodeproj" -scheme App -configuration Debug \
  -sdk iphonesimulator -destination "id=$udid" -derivedDataPath "$dd" \
  CODE_SIGNING_ALLOWED=NO SWIFT_VERSION=5.0 build >"$S2_DIR/ios-build.log" 2>&1 ||
  { grep "error:" "$S2_DIR/ios-build.log" | head -20; exit 1; }
xcrun simctl install "$udid" "$dd/Build/Products/Debug-iphonesimulator/App.app"
echo installed
