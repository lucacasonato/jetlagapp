# Monaco fixture map

One small real city, built end to end by the map pipeline and committed so that
local runs, tests and CI need no network. The files are named by their SHA-256,
as in the object store. `real-map.ts` pins the manifest hash
(`REAL_MAP_PINS.monaco`) and checks every file against the manifest.

```ts
// Deno, Node and Vitest read this directory:
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
const map = await loadRealMapFromDisk();
// map.bundle, map.index, map.extras (layers, streets, DEM), map.answerMap

// Anywhere else, pass a reader for the files (the gallery fetches them
// through Vite, see `galleryRealMap()` in `apps/gallery/src/fixture-map.ts`):
import { loadRealMap } from "@jetlag/fixtures";
```

## Why Monaco

- It is the smallest Geofabrik region with a railway station, so the whole build
  (extract, DEM, basemap) is 2.4 MB and fits in the repository.
- It has a coast with a harbour, an international border (France, a named border
  line), hills (sea level to 488 m inside the box, the high ground being in
  France at its north edge), nine quartiers, 28 transit lines (26 bus and 2
  rail) and 83 stations, which is in the S range (30 to 100).
- Luxembourg City was the other candidate. It has trams and more lines, but no
  coast, and its extract is country-sized.

## What it covers

Layers: coastline, landmass, body of water, international border, admin
divisions 1 to 3, admin borders 1 and 2, streets, DEM, basemap (z0 to z15).
Question types with real answers: radar, thermometer, matching (country,
landmass, street, museum, park, hospital, library, movie theater, zoo,
consulate, station name length, transit line), measuring (coastline, border,
admin border, body of water, sea level, mountain, rail station, museum and the
other point categories), tentacles (museums, libraries, movie theaters,
hospitals, zoos). The question availability in the bundle lists what is disabled
or always null.

## Curation

The decisions are in `pipelines/maps/runner/fixtures/monaco/inputs.json` and are
re-applied on every rebuild:

- Transit review queue: 33 items. Nine groups of stops that are one place are
  merged (Le Rocher, Place d'Armes, Fontvieille centre, Villa Paloma, the
  cemetery, the Grimaldi Forum, ...), nine pairs are kept apart, and six
  stations are renamed where the sources disagree on the name.
- Division levels: 1 country (OSM level 2), 2 commune (levels 8 and 10), 3
  quartier (level 10, nine of them). The Monaco extract has Monaco's boundaries
  only, so a place in France has no country on this map.
- Categories: park, museum, foreign consulate and mountain take their
  medium-confidence candidates (`inclusive`; parks under 0.3 ha are left out).
  Amusement park is disabled: its only candidate is a spa.

## Validation report

No errors. Warnings that remain:

- `REVIEW_QUEUE_UNRESOLVED` (1): an unnamed 4.7 ha hospital area next to the
  hospital that is already included. A single feature can only be decided with
  the curation tools of MAP-06b.
- `CATEGORY_EMPTY`: commercial airport, aquarium, golf course, high speed line,
  metro line. Monaco has none, so those questions answer null.
- `STATION_NO_PATTERN` (9): stops that only OSM knows, with no route.
- `ADMIN_LEVEL_GAPS` (3): the divisions of levels 1 to 3 cover 42% of the land
  inside the border. Coverage is measured over land, so the sea does not count,
  but the French land inside the box does, and the Monaco extract has no
  divisions for it. That is under 50%, so `matching.admin_1`, `admin_2` and
  `admin_3` are disabled. A wider extract with the French boundaries would make
  them available.

## Rebuild

```sh
docker build -f pipelines/maps/Dockerfile -t jetlag-map-pipeline .
pipelines/maps/runner/fixtures/monaco/build.sh
```

`build.sh` runs the pipeline image on `inputs.json` with the pinned OSM extract,
GTFS feed and Transitous catalog from
`pipelines/maps/runner/fixtures/monaco/sources/`, downloads the land polygons
(900 MB, kept in `.local/map-build`), the DEM tile and the basemap extract, and
then copies the result here and updates the pin. A rebuild with the same
pipeline version gives the same hashes. The build needs network for those three
downloads only.

Do not edit the files by hand: change `inputs.json` and rebuild.
