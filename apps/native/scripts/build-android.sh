#!/bin/sh
# Builds the Android shell, unsigned release included.
# Usage: build-android.sh [assembleDebug|assembleRelease ...]
set -eu

# Gradle needs the SDK location. Default to Android Studio's.
if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/Library/Android/sdk" ]; then
  ANDROID_HOME="$HOME/Library/Android/sdk"
  export ANDROID_HOME
fi

cd "$(dirname "$0")/.."
pnpm exec vite build
scripts/pack-check-vendor.sh
pnpm exec cap sync android

[ "$#" -gt 0 ] || set -- assembleDebug assembleRelease
cd ../android
./gradlew "$@"
