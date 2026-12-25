#!/bin/sh
# Prints the id of an available iPhone simulator, for `xcodebuild -destination`
# on a CI runner. Fails when the image has none.
set -eu
id=$(xcrun simctl list devices available | grep -m1 'iPhone' | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' || true)
[ -n "$id" ] || { echo "no iPhone simulator available" >&2; exit 1; }
echo "$id"
