// DuckDB-spatial scripts of the physical layers (02 §2.3, §2.5). Pure text
// generation: `mod.ts` runs them in order against one database file, so each
// script can use the tables of the earlier ones.
//
// All geometry work happens in metres, in an azimuthal equidistant projection
// centred on the border (`to_m`), and is turned back into degrees at the end
// (`to_out`), simplified to 1 m and rounded to 1e-6 degrees.
import type { BBoxDeg } from "@jetlag/maps-protocol";
import {
  BORDER_COAST_TOLERANCE_M,
  BUFFER_QUAD_SEGMENTS,
  COAST_CORNER_SHARE,
  COAST_SEGMENT_M,
  COORD_STEP_DEG,
  GREAT_LAKE_WIKIDATA,
  NON_STREET_HIGHWAYS,
  NON_WATER_VALUES,
  SIMPLIFY_M,
  STREET_BUFFER_M,
  STREET_JOIN_M,
} from "./constants.ts";
import {
  bboxWkt,
  type ClipRegion,
  multiPolygonWkt,
  sqlString,
} from "./geometry.ts";

export interface SqlParams {
  /** PROJ string of the working projection. */
  proj: string;
  region: ClipRegion;
  /** Border bbox grown by the coast frame (02 §2.3 step 1). */
  frame: BBoxDeg;
  /** Narrowest channel that counts as coast, metres. */
  widthM: number;
}

const list = (values: readonly string[]) => values.map(sqlString).join(", ");

const EMPTY_POLYGON = "ST_GeomFromText('POLYGON EMPTY')";

/** Shared by every script: extension, axis order and the two projection macros. */
export function preamble(p: SqlParams): string {
  return `LOAD spatial;
SET geometry_always_xy = true;
CREATE OR REPLACE TEMP MACRO to_m(g) AS ST_Transform(g, 'EPSG:4326', ${
    sqlString(p.proj)
  }, always_xy := true);
CREATE OR REPLACE TEMP MACRO to_deg(g) AS ST_Transform(g, ${
    sqlString(p.proj)
  }, 'EPSG:4326', always_xy := true);
-- Simplify to 1 m in metres, back to degrees, round to 1e-6 degrees.
CREATE OR REPLACE TEMP MACRO to_out(g) AS ST_ReducePrecision(to_deg(ST_SimplifyPreserveTopology(g, ${SIMPLIFY_M}.0)), ${COORD_STEP_DEG});
`;
}

export interface SetupInputs {
  /** A vector file GDAL reads, with the land polygons near the frame (EPSG:4326). */
  landPath: string;
  /** Newline-delimited GeoJSON written by `osmium export`; null when the file has no features. */
  waterFile: string | null;
  bordersFile: string | null;
  streetsFile: string | null;
}

function loadJson(
  table: string,
  file: string | null,
  columns: string,
  where = "true",
): string {
  const select = file === null
    ? `SELECT ${columns}
FROM (SELECT NULL::VARCHAR AS id, NULL::JSON AS geometry, NULL::JSON AS properties) WHERE false`
    : `SELECT ${columns}
FROM read_json(${
      sqlString(file)
    }, format = 'newline_delimited', columns = {id: 'VARCHAR', geometry: 'JSON', properties: 'JSON'})
WHERE ${where}`;
  return `CREATE OR REPLACE TABLE ${table} AS\n${select};\n`;
}

/**
 * Border, clip masks, land polygons and the OSM features the layers read.
 * Tables: `region`, `clip`, `street_clip`, `land`, `osm_water`, `osm_borders`,
 * `osm_streets`.
 */
export function setupSql(p: SqlParams, inputs: SetupInputs): string {
  const { region, frame } = p;
  const exclusions = region.exclusions.length === 0
    ? null
    : multiPolygonWkt(region.exclusions);
  const subtract = exclusions !== null && !region.featuresInExclusionsCount;
  const cut = (geometry: string) =>
    subtract
      ? `ST_Difference(${geometry}, ST_MakeValid(to_m(ST_GeomFromText(${
        sqlString(exclusions)
      }))))`
      : geometry;

  return `${preamble(p)}
CREATE OR REPLACE TABLE region AS SELECT
  ST_MakeValid(to_m(ST_GeomFromText(${
    sqlString(multiPolygonWkt(region.border))
  }))) AS border,
  ST_MakeValid(to_m(ST_GeomFromText(${sqlString(bboxWkt(frame))}))) AS frame;
-- Features exist inside the border only (02 §1.9); exclusion zones cut them out
-- only when the map says features inside them do not count (02 §1.4).
CREATE OR REPLACE TABLE clip AS SELECT ${cut("border")} AS g FROM region;
CREATE OR REPLACE TABLE street_clip AS
SELECT ${cut(`ST_Buffer(border, ${STREET_BUFFER_M}.0)`)} AS g FROM region;

CREATE OR REPLACE TABLE land AS
SELECT COALESCE(
  ST_Union_Agg(ST_Intersection(ST_MakeValid(to_m(geom)), (SELECT frame FROM region))),
  ${EMPTY_POLYGON}) AS g
FROM ST_Read(${sqlString(inputs.landPath)});

${
    loadJson(
      "osm_water",
      inputs.waterFile,
      `id, NULLIF(trim(properties->>'name'), '') AS name,
  properties->>'natural' AS nat, properties->>'water' AS water,
  properties->>'wikidata' AS wikidata,
  ST_MakeValid(to_m(ST_GeomFromGeoJSON(geometry))) AS g`,
      `coalesce(properties->>'water', '') NOT IN (${list(NON_WATER_VALUES)})
  AND coalesce(properties->>'leisure', '') <> 'swimming_pool'`,
    )
  }
${
    loadJson(
      "osm_borders",
      inputs.bordersFile,
      `id, NULLIF(trim(properties->>'name'), '') AS name,
  properties->>'maritime' AS maritime, properties->>'disputed' AS disputed,
  ST_MakeValid(to_m(ST_GeomFromGeoJSON(geometry))) AS g`,
      `properties->>'boundary' = 'administrative' AND properties->>'admin_level' = '2'`,
    )
  }
${
    loadJson(
      "osm_streets",
      inputs.streetsFile,
      `id, trim(properties->>'name') AS name, properties->>'highway' AS highway,
  to_m(ST_GeomFromGeoJSON(geometry)) AS g`,
      `NULLIF(trim(properties->>'name'), '') IS NOT NULL
  AND properties->>'highway' NOT IN (${list(NON_STREET_HIGHWAYS)})
  AND coalesce(properties->>'access', '') NOT IN ('private', 'no')
  AND coalesce(properties->>'foot', '') NOT IN ('no', 'private')
  AND coalesce(properties->>'area', '') <> 'yes'`,
    )
  }`;
}

/**
 * Coastline (02 §2.3). Water is the sea (the frame minus the land polygons)
 * plus the OSM water polygons. The water is opened (eroded and dilated by half
 * the width), so only places where a disc of the full width fits remain. The
 * opened parts that reach the frame edge (the open sea) or a Great Lake are
 * the coastal core, and the shore within `COAST_CORNER_SHARE` of the radius of
 * that core is the coast. A lagoon behind a mouth narrower than the width is
 * its own part, reaches neither, and so is not coast.
 * Tables: `water_all`, `coastal_water`, `coastline_out`.
 */
export function coastlineSql(p: SqlParams): string {
  const r = p.widthM / 2;
  const q = BUFFER_QUAD_SEGMENTS;
  return `${preamble(p)}
CREATE OR REPLACE TABLE water_all AS
SELECT ST_Union(
  ST_Difference(r.frame, l.g),
  COALESCE((SELECT ST_Union_Agg(ST_Intersection(g, r.frame)) FROM osm_water), ${EMPTY_POLYGON})
) AS g FROM region r, land l;

CREATE OR REPLACE TABLE opened_parts AS
SELECT unnest(ST_Dump(ST_Buffer(ST_Buffer(ST_SimplifyPreserveTopology(g, ${SIMPLIFY_M}.0), ${-r}, ${q}), ${r}, ${q}))).geom AS g
FROM water_all;

CREATE OR REPLACE TABLE great_lakes AS
SELECT COALESCE(ST_Union_Agg(g), ${EMPTY_POLYGON}) AS g FROM osm_water
WHERE wikidata IN (${list(GREAT_LAKE_WIKIDATA)});

CREATE OR REPLACE TABLE coastal_zone AS
SELECT ST_Buffer(COALESCE(ST_Union_Agg(p.g), ${EMPTY_POLYGON}), ${
    r * COAST_CORNER_SHARE
  }, ${q}) AS g
FROM opened_parts p, region r, great_lakes gl
WHERE ST_Intersects(p.g, ST_Buffer(ST_Boundary(r.frame), ${r + 1}))
   OR ST_Intersects(p.g, gl.g);

CREATE OR REPLACE TABLE coastal_water AS
SELECT ST_Intersection(w.g, z.g) AS g FROM water_all w, coastal_zone z;

CREATE OR REPLACE TABLE coast_merged AS
SELECT unnest(ST_Dump(ST_LineMerge(ST_CollectionExtract(
  ST_Intersection(ST_Intersection(ST_Boundary(w.g), ST_Buffer(r.frame, -1.0)), ST_Intersection(z.g, k.g)), 2)))).geom AS g
FROM water_all w, region r, coastal_zone z, clip k;

CREATE OR REPLACE TABLE coast_pieces AS
SELECT ST_LineSubstring(m.g, t.i::DOUBLE / m.n, (t.i + 1)::DOUBLE / m.n) AS g
FROM (SELECT g, ceil(ST_Length(g) / ${COAST_SEGMENT_M}.0)::INTEGER AS n
      FROM coast_merged WHERE ST_Length(g) > 0) m,
     LATERAL generate_series(0, m.n - 1) AS t(i);

CREATE OR REPLACE TABLE coastline_out AS
SELECT 'c' || substr(md5(ST_AsText(ST_ReducePrecision(g, 0.01))), 1, 12) AS id,
  NULL::VARCHAR AS name, ST_Multi(to_out(g)) AS geom
FROM coast_pieces
WHERE NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * Water bodies (02 §1.9, `body_of_water`): named OSM water polygons and the
 * sea along the coast. Named river lines are not here: the layer holds
 * polygons only.
 * Table: `water_out`.
 */
export function waterSql(p: SqlParams): string {
  return `${preamble(p)}
CREATE OR REPLACE TABLE water_parts AS
SELECT w.id, w.name, ST_CollectionExtract(ST_Intersection(w.g, k.g), 3) AS g
FROM osm_water w, clip k
WHERE w.name IS NOT NULL AND ST_Intersects(w.g, k.g)
UNION ALL
SELECT 'sea' || substr(md5(ST_AsText(ST_ReducePrecision(s.g, 0.01))), 1, 12), NULL::VARCHAR, s.g
FROM (SELECT unnest(ST_Dump(ST_CollectionExtract(ST_Intersection(c.g, k.g), 3))).geom AS g
      FROM coastal_water c, clip k) s;

CREATE OR REPLACE TABLE water_out AS
SELECT id, name, ST_Multi(ST_CollectionExtract(to_out(g), 3)) AS geom
FROM water_parts
WHERE NOT ST_IsEmpty(g) AND NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * International borders (02 §1.9, §2.3): admin_level 2 boundary ways, on land
 * only, minus the stretches along the coast (sea boundaries are not borders)
 * and minus disputed and maritime ways (review queue, MAP-04a).
 * Table: `borders_out`.
 */
export function bordersSql(p: SqlParams): string {
  return `${preamble(p)}
CREATE OR REPLACE TABLE coast_mask AS
SELECT ST_Buffer(ST_Intersection(ST_Boundary(l.g), ST_Buffer(r.frame, -1.0)), ${BORDER_COAST_TOLERANCE_M}.0) AS g
FROM land l, region r;

CREATE OR REPLACE TABLE border_lines AS
SELECT b.id, b.name,
  ST_CollectionExtract(ST_Intersection(
    ST_Difference(ST_Intersection(b.g, l.g), m.g), k.g), 2) AS g
FROM osm_borders b, land l, coast_mask m, clip k
WHERE coalesce(b.maritime, 'no') <> 'yes' AND coalesce(b.disputed, 'no') <> 'yes'
  AND ST_Intersects(b.g, k.g);

CREATE OR REPLACE TABLE borders_out AS
SELECT id, name, ST_Multi(ST_CollectionExtract(to_out(g), 2)) AS geom
FROM border_lines
WHERE NOT ST_IsEmpty(g) AND NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * Named streets (02 §1.9, §4.2.2): walkable named ways. Ways with the same
 * name whose ends touch form one street (a name change ends a street), with
 * the id `s{lowest way id}`. Clipped to the border plus a margin.
 * Table: `streets_out`.
 */
export function streetsSql(p: SqlParams): string {
  return `${preamble(p)}
CREATE OR REPLACE TABLE street_ways AS
SELECT w.id, w.name, w.highway, w.g,
  ST_ClusterDBSCAN(w.g, ${STREET_JOIN_M}, 1) OVER (PARTITION BY w.name) AS cluster
FROM osm_streets w, street_clip k
WHERE ST_Intersects(w.g, k.g);

CREATE OR REPLACE TABLE street_components AS
SELECT name, cluster,
  's' || min(CAST(substr(id, 2) AS BIGINT)) AS id,
  arg_max(highway, ST_Length(g)) AS highway,
  ST_LineMerge(ST_Union_Agg(g)) AS g
FROM street_ways GROUP BY name, cluster;

CREATE OR REPLACE TABLE street_clipped AS
SELECT s.id, s.name, s.highway, to_out(ST_Intersection(s.g, k.g)) AS g
FROM street_components s, street_clip k;

CREATE OR REPLACE TABLE streets_out AS
SELECT id, name, highway, ST_Multi(ST_CollectionExtract(g, 2)) AS geom
FROM street_clipped
WHERE NOT ST_IsEmpty(ST_CollectionExtract(g, 2))
ORDER BY id;
`;
}

/** Writes a result table as a FlatGeobuf layer file with a spatial index. */
export function exportSql(
  p: SqlParams,
  table: string,
  columns: readonly string[],
  geometry: "MULTILINESTRING" | "MULTIPOLYGON",
  layerName: string,
  path: string,
): string {
  return `${preamble(p)}
COPY (SELECT ${columns.join(", ")}, geom FROM ${table} ORDER BY id) TO ${
    sqlString(path)
  } WITH (FORMAT GDAL, DRIVER 'FlatGeobuf', SRS 'EPSG:4326', GEOMETRY_TYPE '${geometry}', LAYER_NAME ${
    sqlString(layerName)
  }, LAYER_CREATION_OPTIONS ('SPATIAL_INDEX=YES'));
`;
}

export function countSql(table: string): string {
  return `SELECT count(*)::INTEGER AS n FROM ${table};`;
}
