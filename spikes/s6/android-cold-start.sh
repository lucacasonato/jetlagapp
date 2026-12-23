#!/bin/sh
# SPIKE S6 (throwaway). Force-stops the app, starts it and prints the S6 and
# LiveUpdate log lines after N seconds (default 8). Needs ANDROID_SERIAL when
# more than one device is attached.
set -eu

adb shell am force-stop dev.lcas.jetlagapp
adb logcat -c
adb shell am start -n dev.lcas.jetlagapp/.MainActivity >/dev/null
sleep "${1:-8}"
adb logcat -d -v time |
  grep -E "\[s6 |D/LiveUpdate|E/LiveUpdate|W/LiveUpdate" |
  sed -E 's/I\/Capacitor\/Console\( *[0-9]+\): File: [^ ]* - Line [0-9]+ - Msg: //'
