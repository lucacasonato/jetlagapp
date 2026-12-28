#!/bin/sh
# Prints the id of an available iPhone simulator, for `xcodebuild -destination`
# on a CI runner. Fails when the image has none.
#
# The simulator is booted, and this waits until it has finished booting.
# Otherwise `xcodebuild test` boots it, and the first test runs while the new
# simulator is still setting itself up: launching the app takes half a minute
# and a native sheet takes longer than the test waits for it.
set -eu
id=$(xcrun simctl list devices available | grep -m1 'iPhone' | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' || true)
[ -n "$id" ] || { echo "no iPhone simulator available" >&2; exit 1; }
xcrun simctl bootstatus "$id" -b >&2
echo "$id"
