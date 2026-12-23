#!/bin/sh
# Rebuilds the binary fixtures from fixture.osm and basemap.geojson with the
# tools of the pipeline image. Run from the repository root:
#   docker run --rm --entrypoint sh -v "$PWD/pipelines/maps/runner/fixtures:/fx" \
#     jetlag-map-pipeline /fx/build-fixtures.sh
# The extract is dated 2026-12-22 and the basemap build is 20261222, which are
# the pinned values of the self-test (`src/selftest.ts`).
set -eu
cd /fx
mkdir -p geofabrik/test/fixture protomaps
osmium cat --overwrite \
  --output-header=osmosis_replication_timestamp=2026-12-22T21:21:12Z \
  -o geofabrik/test/fixture/fixture-261222.osm.pbf fixture.osm
rm -f protomaps/20261222.pmtiles
tippecanoe --quiet --force -Z0 -z6 -l fixture -o protomaps/20261222.pmtiles basemap.geojson
ls -l geofabrik/test/fixture protomaps
