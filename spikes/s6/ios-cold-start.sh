#!/bin/sh
# SPIKE S6 (throwaway). iOS simulator twin of android-cold-start.sh.
#   IOS_UDID=<simulator> sh spikes/s6/ios-cold-start.sh [seconds]
set -eu

U="$IOS_UDID"
xcrun simctl terminate "$U" dev.lcas.jetlagapp 2>/dev/null || true
sleep 1
xcrun simctl launch "$U" dev.lcas.jetlagapp >/dev/null
sleep "${1:-8}"
xcrun simctl spawn "$U" log show --last "$(( ${1:-8} + 3 ))s" --style compact \
  --predicate 'process == "App"' |
  grep -E "\[s6 |LiveUpdate|Rolling|blocked" |
  sed -E 's/^([0-9:.-]+ ?[0-9:.]*) .*(\[s6 .*)$/\1 \2/'
