#!/bin/sh
# Rebuilds the binary fixtures from fixture.osm, basemap.geojson, physical.osm,
# land.geojson and dem.asc with the tools of the pipeline image. Run from the
# repository root:
#   docker run --rm --entrypoint sh -v "$PWD/pipelines/maps/runner/fixtures:/fx" \
#     jetlag-map-pipeline /fx/build-fixtures.sh
# transit/mini-gtfs.zip is the zip of transit/mini-gtfs/*.txt (`zip -X -j`).
# The extracts are dated 2026-12-22 and the basemap build is 20261222, which
# are the pinned values of the self-test (`src/selftest.ts`).
# physical.osm, land.geojson and dem.asc are written by physical-fixtures.ts.
set -eu
cd /fx
mkdir -p geofabrik/test/fixture geofabrik/test/physical protomaps transit land dem
osmium cat --overwrite \
  --output-header=osmosis_replication_timestamp=2026-12-22T21:21:12Z \
  -o geofabrik/test/fixture/fixture-261222.osm.pbf fixture.osm
osmium cat --overwrite \
  --output-header=osmosis_replication_timestamp=2026-12-22T21:21:12Z \
  -o geofabrik/test/physical/physical-261222.osm.pbf physical.osm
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

# Land polygons as osmdata ships them: a zipped shapefile.
rm -rf land/land-polygons-split-4326 land/land-polygons-split-4326.zip
mkdir -p land/land-polygons-split-4326
ogr2ogr -f "ESRI Shapefile" land/land-polygons-split-4326/land_polygons.shp \
  land.geojson -nln land_polygons
(cd land && sozip -r land-polygons-split-4326.zip land-polygons-split-4326)
rm -rf land/land-polygons-split-4326
# One GLO-30 style tile (1 degree, N43 E007) on a coarse grid.
tile=Copernicus_DSM_COG_10_N43_00_E007_00_DEM
mkdir -p "dem/$tile"
rm -f "dem/$tile/$tile.tif"
gdal_translate -q -of GTiff -a_srs EPSG:4326 -co COMPRESS=DEFLATE \
  dem.asc "dem/$tile/$tile.tif"
ls -l geofabrik/test/fixture geofabrik/test/physical protomaps land "dem/$tile"
