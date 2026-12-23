#!/bin/sh
# Rebuilds the Monaco fixture map with the pipeline image and publishes it to
# packages/fixtures/maps/monaco. Run from anywhere:
#   docker build -f pipelines/maps/Dockerfile -t jetlag-map-pipeline .
#   pipelines/maps/runner/fixtures/monaco/build.sh
# Needs network for the land polygons, the DEM tile and the basemap extract
# (the OSM extract, the GTFS feed and the Transitous catalog are in sources/).
# The store is kept in $WORK (default .local/map-build/monaco) so a second
# run does not download the 900 MB land polygons again.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../../.." && pwd)
image=${IMAGE:-jetlag-map-pipeline}
work=${WORK:-$root/.local/map-build/monaco}

mkdir -p "$work/store" "$work/work"
chmod 777 "$work/store" "$work/work"
cp -R "$here/sources/." "$work/store/sources/"
deno run --allow-read "$here/make-request.ts" > "$work/request.json"

docker run --rm \
  -v "$work/store:/store" -v "$work/work:/work" \
  -v "$work/request.json:/request.json:ro" \
  -e STORE_DIR=/store -e PIPELINE_TOKEN=local-fixture-build \
  "$image" run /request.json > "$work/run.ndjson"

deno run --allow-read --allow-write "$here/publish.ts" \
  "$work/store" "$work/run.ndjson"
