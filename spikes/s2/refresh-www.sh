#!/bin/sh
# SPIKE S2 (throwaway). After editing the test page: rebuild www, copy it into
# the scratch app and sync both shells. Then run build-ios.sh / gradlew.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
S2_DIR="${S2_DIR:-/tmp/s2}"
sh "$HERE/make-www.sh" >/dev/null
rsync -a --delete "$S2_DIR/www/" "$S2_DIR/app/native/www/"
(cd "$S2_DIR/app/native" && pnpm exec cap sync >/dev/null)
echo synced
