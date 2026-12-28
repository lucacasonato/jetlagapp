#!/bin/sh
# Launches the app once on the CI simulator before the tests, and returns when
# its web view has loaded the page (Capacitor prints "WebView loaded").
#
# The first launch on a fresh simulator starts WebKit's processes cold: on a
# runner the page has taken 40 seconds to draw, against two seconds for every
# launch after it. That is setup, not what a test measures, so it happens here.
#
# Every phase says what it does, and each has its own bound well inside the
# CI step's limit: a phase that does not finish fails the step with what the
# app printed so far, instead of hanging until the step is cancelled.
# Usage: ci-ios-warm-up.sh <simulator id> <path to App.app>
set -eu
id=$1
app=$2
INSTALL_LIMIT=90
PAGE_LIMIT=150

say() { echo "ci-ios-warm-up.sh [$(date -u +%H:%M:%S)]: $*" >&2; }

# Runs a command in the background and fails if it is still running after
# the given number of seconds.
bounded() {
  limit=$1
  what=$2
  shift 2
  "$@" &
  pid=$!
  waited=0
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$limit" ]; then
      kill "$pid" 2>/dev/null || true
      say "$what did not finish in $limit s"
      exit 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
  wait "$pid"
}

bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
say "simulator $id: $(xcrun simctl list devices | grep "$id" | sed 's/^ *//')"

say "installing $bundle"
bounded "$INSTALL_LIMIT" "installing the app" xcrun simctl install "$id" "$app"
say "installed"

log=$(mktemp)
say "launching, then waiting for the page (at most $PAGE_LIMIT s)"
xcrun simctl launch --console-pty --terminate-running-process "$id" "$bundle" >"$log" 2>&1 </dev/null &
launcher=$!
waited=0
until grep -q "WebView loaded" "$log"; do
  if ! kill -0 "$launcher" 2>/dev/null; then
    say "the launch ended before the page loaded; it printed:"
    cat "$log" >&2
    exit 1
  fi
  if [ "$waited" -ge "$PAGE_LIMIT" ]; then
    say "the page did not load in $PAGE_LIMIT s; the app printed:"
    cat "$log" >&2
    say "app process: $(xcrun simctl spawn "$id" launchctl list 2>/dev/null | grep "$bundle" || echo 'not running')"
    kill "$launcher" 2>/dev/null || true
    exit 1
  fi
  if [ "$waited" -gt 0 ] && [ $((waited % 15)) -eq 0 ]; then
    say "still waiting after $waited s ($(wc -l <"$log" | tr -d ' ') lines from the app so far)"
  fi
  sleep 1
  waited=$((waited + 1))
done
say "the page loaded after $waited s"
xcrun simctl terminate "$id" "$bundle" || true
wait "$launcher" 2>/dev/null || true
rm -f "$log"
say "done"
