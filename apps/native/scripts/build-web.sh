#!/bin/sh
# Builds the web layer the shells embed. Run from anywhere.
#
# By default it is the web app (apps/web, CLI-01): Capacitor's webDir is its
# `build/`. The shells reach the local api, so the build names it (also in the
# CSP); a release build sets JETLAG_PUBLIC_API_URL to the real api first.
#
# JETLAG_NATIVE_WEB=check builds the check pages in placeholder/ instead
# (live-update rollback, push demo, media, pack and courier checks, NAT-*) into
# dist/, which is webDir then. The same variable must be set for `cap sync`.
set -eu

cd "$(dirname "$0")/.."
if [ "${JETLAG_NATIVE_WEB:-app}" = "check" ]; then
  pnpm exec vite build
  scripts/pack-check-vendor.sh
else
  if [ "${JETLAG_RELEASE:-}" = "1" ] && [ -z "${JETLAG_PUBLIC_API_URL:-}" ]; then
    echo "build-web.sh: a release build needs JETLAG_PUBLIC_API_URL" >&2
    exit 1
  fi
  # The app reads map files (and media) straight from the buckets, so the
  # page policy must name them. Against a deployed api that means its maps
  # and media bucket origins; the local stack serves map files itself.
  if [ -n "${JETLAG_PUBLIC_API_URL:-}" ] && [ -z "${JETLAG_BUCKET_ORIGINS:-}" ]; then
    echo "build-web.sh: JETLAG_PUBLIC_API_URL is set but JETLAG_BUCKET_ORIGINS is not: the map will not load" >&2
    if [ "${JETLAG_RELEASE:-}" = "1" ]; then
      exit 1
    fi
  fi
  JETLAG_PUBLIC_API_URL="${JETLAG_PUBLIC_API_URL:-https://localhost:8443}" \
    pnpm --filter @jetlag/web run build
fi
