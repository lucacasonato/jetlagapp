#!/bin/sh
# SPIKE S6 (throwaway). Builds a scratch Capacitor app from the NAT-01 shells
# plus the live-update plugin, outside the repository. Nothing in apps/ changes.
#
#   S6_DIR=/tmp/s6 sh spikes/s6/setup-app.sh
#
# Needs $S6_DIR/tls (mkcert cert + rootCA.pem) and $S6_DIR/keys (see README).
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
S6_DIR="${S6_DIR:-$ROOT/.local/s6}"
APP="$S6_DIR/app"

rm -rf "$APP"
mkdir -p "$APP"
rsync -a --exclude build --exclude .gradle "$ROOT/apps/android/" "$APP/android/"
rsync -a --exclude build "$ROOT/apps/ios/" "$APP/ios/"
mkdir -p "$APP/native"

cat >"$APP/native/package.json" <<'JSON'
{
  "name": "s6-app",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "@capacitor/android": "9.2.1",
    "@capacitor/core": "9.2.1",
    "@capacitor/ios": "9.2.1",
    "@capawesome/capacitor-live-update": "9.1.0"
  },
  "devDependencies": {
    "@capacitor/cli": "9.2.1",
    "typescript": "7.1.2"
  }
}
JSON
pnpm --dir "$APP/native" install --ignore-workspace

# One-line PEM, the form the plugin config takes.
tr -d '\n' <"$S6_DIR/keys/public.pem" >"$S6_DIR/pubkey.txt"
export S6_PUBKEY="$S6_DIR/pubkey.txt"
cp "$HERE/app/capacitor.config.ts" "$APP/native/"

# The built-in bundle.
S6_DIR="$S6_DIR" deno run --no-lock -A "$HERE/publish.ts" web builtin "$APP/native/www"


(cd "$APP/native" && pnpm exec cap sync)
