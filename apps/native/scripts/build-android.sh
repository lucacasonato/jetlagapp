#!/bin/sh
# Builds the Android shell, unsigned release included.
# Usage: build-android.sh [assembleDebug|assembleRelease ...]
set -eu

cd "$(dirname "$0")/.."
pnpm exec cap sync android

[ "$#" -gt 0 ] || set -- assembleDebug assembleRelease
cd ../android
./gradlew "$@"
