#!/bin/sh
# Rebuilds the binary fixtures from fixture.osm and basemap.geojson with the
# tools of the pipeline image. Run from the repository root:
#   docker run --rm --entrypoint sh -v "$PWD/pipelines/maps/runner/fixtures:/fx" \
#     jetlag-map-pipeline /fx/build-fixtures.sh
# transit/mini-gtfs.zip is the zip of transit/mini-gtfs/*.txt (`zip -X -j`).
# The extract is dated 2026-12-22 and the basemap build is 20261222, which are
# the pinned values of the self-test (`src/selftest.ts`).
set -eu
cd /fx
mkdir -p geofabrik/test/fixture protomaps transit
osmium cat --overwrite \
  --output-header=osmosis_replication_timestamp=2026-12-22T21:21:12Z \
  -o geofabrik/test/fixture/fixture-261222.osm.pbf fixture.osm
# The transit objects of the extract as OPL, for the offline unit tests. The
# expressions are TRANSIT_FILTER in src/tools.ts.
RV=train,subway,light_rail,tram,bus,trolleybus,ferry,monorail,funicular
osmium tags-filter --overwrite -o /tmp/transit.osm.pbf \
  geofabrik/test/fixture/fixture-261222.osm.pbf \
  nwr/railway=station,halt,tram_stop nwr/public_transport=station \
  nwr/highway=bus_stop nwr/amenity=bus_station,ferry_terminal \
  nwr/aerialway=station r/public_transport=stop_area \
  "r/route=$RV" "r/route_master=$RV"
osmium cat --overwrite -f opl -o transit/fixture.opl /tmp/transit.osm.pbf
rm -f protomaps/20261222.pmtiles
tippecanoe --quiet --force -Z0 -z6 -l fixture -o protomaps/20261222.pmtiles basemap.geojson
ls -l geofabrik/test/fixture protomaps
