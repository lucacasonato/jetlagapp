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
#
# A launch that never starts the app (no output, no process) has failed on a
# runner. When any phase fails, this prints what the simulator knows about the
# app and about SpringBoard, which starts it: the launch's state, the app's
# container, the simulator's processes, its log and any crash report.
# Usage: ci-ios-warm-up.sh <simulator id> <path to App.app>
set -eu
id=$1
app=$2
INSTALL_LIMIT=90
READY_LIMIT=60
PAGE_LIMIT=150
LOG_LINES=120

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

# Like bounded, for the diagnostics: runs a shell snippet and gives up on it
# after the given number of seconds, without ending the script.
limited() {
  limit=$1
  shift
  sh -c "$*" >&2 2>&1 &
  pid=$!
  waited=0
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$limit" ]; then
      kill "$pid" 2>/dev/null || true
      echo "(gave up after $limit s)" >&2
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  wait "$pid" || echo "(exit status $?)" >&2
}

# Prints what is needed to tell why the app did not start. Every command in
# it is bounded, and none of it changes the simulator.
diagnose() {
  say "diagnostics: the simulator's processes that matter for a launch"
  limited 20 "xcrun simctl spawn '$id' launchctl list | grep -E 'SpringBoard|FrontBoard|installd|runningboardd|$bundle' || echo 'none of them are running'"
  say "diagnostics: the app's container (the install, as the simulator sees it)"
  limited 20 "xcrun simctl get_app_container '$id' '$bundle'"
  say "diagnostics: the last $LOG_LINES lines of the simulator's log for the app, SpringBoard and crash reporting"
  limited 60 "xcrun simctl spawn '$id' log show --last 10m --style compact --predicate 'process == \"App\" OR process == \"SpringBoard\" OR process == \"ReportCrash\" OR process == \"runningboardd\" OR eventMessage CONTAINS \"$bundle\"' | tail -n $LOG_LINES"
  say "diagnostics: crash reports of the app on this machine"
  reports="$HOME/Library/Logs/DiagnosticReports"
  limited 20 "ls -lt '$reports' 2>/dev/null | grep -E ' App[-_.]' | head -5 || echo 'none'"
  for report in $(ls -t "$reports"/App[-_.]* 2>/dev/null | head -1); do
    say "diagnostics: $report"
    limited 20 "head -c 6000 '$report'"
  done
  say "diagnostics: the last $LOG_LINES lines of the simulator's system.log"
  limited 20 "tail -n $LOG_LINES '$HOME/Library/Logs/CoreSimulator/$id/system.log' 2>/dev/null || echo 'no system.log'"
}

bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
say "simulator $id: $(xcrun simctl list devices | grep "$id" | sed 's/^ *//')"

say "installing $bundle"
bounded "$INSTALL_LIMIT" "installing the app" xcrun simctl install "$id" "$app"
say "installed"

# SpringBoard starts the app, and can still be starting when `bootstatus` has
# returned; the install has to be registered before it can be launched. Wait,
# once, until both are true. A launch before that has hung with no output and
# no process.
say "waiting for SpringBoard and the app's registration (at most $READY_LIMIT s)"
waited=0
until xcrun simctl spawn "$id" launchctl list 2>/dev/null | grep -q 'com.apple.SpringBoard' &&
  xcrun simctl get_app_container "$id" "$bundle" >/dev/null 2>&1; do
  if [ "$waited" -ge "$READY_LIMIT" ]; then
    say "the simulator was not ready to launch the app after $READY_LIMIT s"
    diagnose
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done
say "ready after $waited s: $(xcrun simctl get_app_container "$id" "$bundle")"

log=$(mktemp)
say "launching, then waiting for the page (at most $PAGE_LIMIT s)"
xcrun simctl launch --console-pty --terminate-running-process "$id" "$bundle" >"$log" 2>&1 </dev/null &
launcher=$!
waited=0
until grep -q "WebView loaded" "$log"; do
  if ! kill -0 "$launcher" 2>/dev/null; then
    status=0
    wait "$launcher" || status=$?
    say "the launch ended with exit status $status before the page loaded; it printed:"
    cat "$log" >&2
    diagnose
    exit 1
  fi
  if [ "$waited" -ge "$PAGE_LIMIT" ]; then
    say "the page did not load in $PAGE_LIMIT s; the app printed:"
    cat "$log" >&2
    say "simctl launch has not returned: no exit status, and a PID only if it printed one above"
    say "app process: $(xcrun simctl spawn "$id" launchctl list 2>/dev/null | grep "$bundle" || echo 'not running')"
    diagnose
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
