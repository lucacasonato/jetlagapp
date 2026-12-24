#!/bin/sh
# Copies MapLibre, PMTiles and the Protomaps styles into dist/vendor for the
# offline pack check (placeholder/pack-check.ts, NAT-07b). They are not
# dependencies of the repo: install them anywhere and point at that directory:
#   npm install --prefix /tmp/libs maplibre-gl@6.23.1 pmtiles@4.5.0 @protomaps/basemaps@5.7.2
#   JETLAG_PACK_CHECK_VENDOR=/tmp/libs pnpm native:build:ios
# Does nothing without JETLAG_PACK_CHECK_VENDOR. Run from apps/native, after `vite build`.
set -eu

[ -n "${JETLAG_PACK_CHECK_VENDOR:-}" ] || exit 0
L="$JETLAG_PACK_CHECK_VENDOR/node_modules"
mkdir -p dist/vendor
# .js, not .mjs: Capacitor's iOS handler has no MIME type for .mjs, and a
# worker script served as octet-stream is refused.
cp "$L/maplibre-gl/dist/maplibre-gl.mjs" dist/vendor/maplibre-gl.js
cp "$L/maplibre-gl/dist/maplibre-gl-worker.mjs" dist/vendor/maplibre-gl-worker.js
cp "$L/maplibre-gl/dist/maplibre-gl.css" dist/vendor/
cp "$L/pmtiles/dist/pmtiles.js" dist/vendor/pmtiles.js
cp "$L/@protomaps/basemaps/dist/basemaps.js" dist/vendor/basemaps.js
