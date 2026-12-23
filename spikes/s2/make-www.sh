#!/bin/sh
# SPIKE S2 (throwaway). Assembles the test page: spike sources, the three
# libraries (installed outside the repo) and the style assets.
#   S2_DIR=/tmp/s2 sh spikes/s2/make-www.sh
# Needs $S2_DIR/libs (maplibre-gl 6.23.1, pmtiles 4.5.0, @protomaps/basemaps
# 5.7.2) and $S2_DIR/assets (glyph ranges and sprites from protomaps/basemaps-assets).
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
S2_DIR="${S2_DIR:-/tmp/s2}"
WWW="$S2_DIR/www"
L="$S2_DIR/libs/node_modules"
rm -rf "$WWW"
mkdir -p "$WWW"
cp "$HERE"/web/* "$WWW/"
# .js, not .mjs: Capacitor's handler has no MIME type for .mjs and a worker
# script served as octet-stream is refused.
cp "$L/maplibre-gl/dist/maplibre-gl.mjs" "$WWW/maplibre-gl.js"
cp "$L/maplibre-gl/dist/maplibre-gl-worker.mjs" "$WWW/maplibre-gl-worker.js"
cp "$L/maplibre-gl/dist/maplibre-gl.css" "$WWW/"
cp "$L/pmtiles/dist/pmtiles.js" "$WWW/pmtiles.js"
cp "$L/@protomaps/basemaps/dist/basemaps.js" "$WWW/basemaps.js"
cp -R "$S2_DIR/assets" "$WWW/assets"
# Capacitor core (for registerPlugin); the web build has no native bridge and ignores it.
cp "$HERE/../../apps/native/node_modules/@capacitor/core/dist/capacitor.js" "$WWW/capacitor-core.js"
echo "$WWW"
