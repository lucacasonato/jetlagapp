# Monaco fixture map: sources and licences

Anything that shows this map or its data must carry these credits. The same
entries are in the map bundle (`attribution`).

| Data                                                           | Source                                                                                                                                                                                        | Licence                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Streets, places, boundaries, coastline, water, hills, stations | © OpenStreetMap contributors, Geofabrik extract `europe/monaco` of 2026-12-22 (`monaco-261222.osm.pbf`)                                                                                       | [ODbL 1.0](https://www.openstreetmap.org/copyright)                                          |
| Land and sea (coastline clip)                                  | OpenStreetMap land polygons, osmdata.openstreetmap.de, December 2026                                                                                                                          | ODbL 1.0                                                                                     |
| Bus lines and stops                                            | Compagnie des Autobus de Monaco GTFS, via data.gouv.fr (`mc/horaires-reseau-urbain-compagnie-des-autobus-de-monaco`, Mobility Database `tdg-83756`)                                           | [Licence Ouverte / Etalab 2.0](https://transport.data.gouv.fr/datasets/gtfs-au-11-aout-2025) |
| Rail stop, regional bus lines and stops                        | OpenStreetMap                                                                                                                                                                                 | ODbL 1.0                                                                                     |
| Elevation                                                      | Contains modified Copernicus DEM GLO-30 data. © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | [Copernicus DEM licence](https://doi.org/10.5270/ESA-c5d3d65)                                |
| Basemap tiles                                                  | Protomaps build 20261222, a derivative of OpenStreetMap                                                                                                                                       | [ODbL 1.0](https://protomaps.com)                                                            |

The curation (merged and separated stations, renamed stations, category
policies, division levels) is in
`pipelines/maps/runner/fixtures/monaco/inputs.json` and is not a source of data
of its own.
