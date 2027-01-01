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
  COAST_DECISION_MARGIN_M,
  COAST_REVIEW_MIN_M,
  COAST_REVIEW_SHARE,
  COAST_SEGMENT_M,
  COAST_TEST_SIMPLIFY_M,
  COORD_STEP_DEG,
  GREAT_LAKE_WIKIDATA,
  NON_STREET_HIGHWAYS,
  NON_WATER_VALUES,
  SIMPLIFY_M,
  STREET_BUFFER_M,
  STREET_JOIN_M,
  WATER_MIN_NAMED_M2,
  WATER_MIN_UNNAMED_M2,
  WATER_SIMPLIFY_M,
} from "./constants.ts";
import type { AreaVerdicts } from "./decisions.ts";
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
  /** The author's accept and reject decisions on review items (02 §1.10). */
  verdicts?: AreaVerdicts | undefined;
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

/** Splits lines into pieces of at most `COAST_SEGMENT_M`. Columns of `extra` are carried along. */
function pieces(src: string, dst: string, extra: readonly string[] = []) {
  const carry = extra.map((c) => `m.${c}, `).join("");
  const inner = extra.map((c) => `${c}, `).join("");
  return `CREATE OR REPLACE TABLE ${dst} AS
SELECT ${carry}ST_LineSubstring(m.g, t.i::DOUBLE / m.n, (t.i + 1)::DOUBLE / m.n) AS g
FROM (SELECT ${inner}g, ceil(ST_Length(g) / ${COAST_SEGMENT_M}.0)::INTEGER AS n
      FROM ${src} WHERE ST_Length(g) > 0) m,
     LATERAL generate_series(0, m.n - 1) AS t(i);
`;
}

const hashId = (prefix: string) =>
  `'${prefix}' || substr(md5(ST_AsText(ST_ReducePrecision(g, 0.01))), 1, 12)`;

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

/** A zone of the width test: the main width, or the review band's edges. */
export interface CoastZone {
  /** Table suffix: `""`, `"_lo"` or `"_hi"`. */
  suffix: "" | "_lo" | "_hi";
  /** Opening radius, metres. */
  open: number;
}

/** The three width tests (02 §2.3 step 5): the width, and 80% and 120% of it. */
export function coastZones(p: SqlParams): CoastZone[] {
  const r = p.widthM / 2;
  return [
    { suffix: "", open: r },
    { suffix: "_lo", open: r * (1 - COAST_REVIEW_SHARE) },
    { suffix: "_hi", open: r * (1 + COAST_REVIEW_SHARE) },
  ];
}

/**
 * The databases the coastline's stages write: the water, and one per width
 * test. They run at the same time, each in its own database, reading the
 * layers' database read-only.
 */
export interface CoastStages {
  water: string;
  zones: Record<CoastZone["suffix"], string>;
}

/**
 * Coastline, first stage (02 §2.3). The OSM water is unioned and each part of
 * the union is simplified by `WATER_SIMPLIFY_M`; a coarser copy of all water
 * (`COAST_TEST_SIMPLIFY_M`) is what the width test reads.
 * Tables: `osm_water_union`, `great_lakes`, `water_coarse`.
 */
export function coastPrepareSql(p: SqlParams): string {
  // Simplified without regard to topology, then repaired: the width test only
  // asks where a disc of hundreds of metres fits.
  const coarse = (g: string) =>
    `ST_MakeValid(ST_Simplify(${g}, ${COAST_TEST_SIMPLIFY_M}.0))`;
  return `${preamble(p)}
CREATE OR REPLACE TABLE osm_water_union AS
SELECT unnest(ST_Dump(COALESCE(ST_Union_Agg(ST_Intersection(w.g, r.frame)), ${EMPTY_POLYGON}))).geom AS g
FROM osm_water w, region r;

CREATE OR REPLACE TABLE great_lakes AS
SELECT COALESCE(ST_Union_Agg(g), ${EMPTY_POLYGON}) AS g FROM osm_water
WHERE wikidata IN (${list(GREAT_LAKE_WIKIDATA)});

CREATE OR REPLACE TABLE water_coarse AS
SELECT ST_Union(
  ${coarse("ST_Difference(r.frame, l.g)")},
  COALESCE((SELECT ST_Union_Agg(${
    coarse("g")
  }) FROM osm_water_union), ${EMPTY_POLYGON})
) AS g FROM region r, land l;
`;
}

const attach = (database: string, as: string) =>
  `ATTACH ${sqlString(database)} AS ${as} (READ_ONLY);\n`;

/**
 * Coastline, water stage: the sea (the frame minus the land polygons) plus
 * the simplified OSM water, in its own database. Table: `water_all`.
 */
export function coastWaterSql(p: SqlParams, layers: string): string {
  return `${preamble(p)}${attach(layers, "layers")}
CREATE OR REPLACE TABLE water_all AS
SELECT ST_Union(
  ST_Difference(r.frame, l.g),
  COALESCE((SELECT ST_Union_Agg(ST_SimplifyPreserveTopology(g, ${WATER_SIMPLIFY_M}.0)) FROM layers.osm_water_union), ${EMPTY_POLYGON})
) AS g FROM layers.region r, layers.land l;
`;
}

/**
 * Coastline, one width test, in its own database. The coarse water is opened
 * (eroded and dilated by `open`), so only places where a disc of twice that
 * fits remain. The opened parts that reach the frame edge (the open sea) or a
 * Great Lake are the coastal core, and the shore within `COAST_CORNER_SHARE`
 * of the main radius of that core is the coast. A lagoon behind a mouth
 * narrower than the width is its own part, reaches neither, and so is not
 * coast. The zones for the review band use the corner buffer of the main
 * width, so that the zone of a wider channel always lies inside the zone of a
 * narrower one. Table: `coastal_zone{suffix}`.
 */
export function coastZoneSql(
  p: SqlParams,
  layers: string,
  zone: CoastZone,
): string {
  const q = BUFFER_QUAD_SEGMENTS;
  const { suffix, open } = zone;
  return `${preamble(p)}${attach(layers, "layers")}
CREATE OR REPLACE TABLE opened_parts AS
SELECT unnest(ST_Dump(ST_Buffer(ST_Buffer(g, ${-open}, ${q}), ${open}, ${q}))).geom AS g
FROM layers.water_coarse;

CREATE OR REPLACE TABLE coastal_zone${suffix} AS
SELECT ST_Buffer(COALESCE(ST_Union_Agg(p.g), ${EMPTY_POLYGON}), ${
    (p.widthM / 2) * COAST_CORNER_SHARE
  }, ${q}) AS g
FROM opened_parts p, layers.region r, layers.great_lakes gl
WHERE ST_Intersects(p.g, ST_Buffer(ST_Boundary(r.frame), ${open + 1}))
   OR ST_Intersects(p.g, gl.g);
`;
}

/**
 * Coastline, last stage, in the layers' database (02 §2.3): the shore of the
 * water inside the coastal zone is the coast. Tables: `water_all`,
 * `coastal_water`, `coastline_out`.
 */
export function coastlineSql(p: SqlParams, stages: CoastStages): string {
  const edited = (p.verdicts?.coastAccepted.length ?? 0) > 0 ||
    (p.verdicts?.coastRejected.length ?? 0) > 0;
  // The shore inside `zone` and the border, as lines.
  const shore = (zoneSql: string, from: string) =>
    `SELECT ST_Intersection(ST_Intersection(ST_Boundary(w.g), ST_Buffer(r.frame, -1.0)), ST_Intersection(${zoneSql}, k.g)) AS g
FROM water_all w, region r, clip k, ${from}`;
  const zones = coastZones(p).map(({ suffix }) =>
    `${
      attach(stages.zones[suffix], `zone_db${suffix}`)
    }CREATE OR REPLACE TABLE coastal_zone${suffix} AS SELECT * FROM zone_db${suffix}.coastal_zone${suffix};
`
  ).join("");
  return `${preamble(p)}${
    attach(stages.water, "water_db")
  }CREATE OR REPLACE TABLE water_all AS SELECT * FROM water_db.water_all;
${zones}
CREATE OR REPLACE TABLE coastal_water AS
SELECT ST_Intersection(w.g, z.g) AS g FROM water_all w, coastal_zone z;

CREATE OR REPLACE TABLE coast_merged AS
SELECT unnest(ST_Dump(ST_LineMerge(ST_CollectionExtract(
  ST_Intersection(ST_Intersection(ST_Boundary(w.g), ST_Buffer(r.frame, -1.0)), ST_Intersection(z.g, k.g)), 2)))).geom AS g
FROM water_all w, region r, coastal_zone z, clip k;

-- Review (02 §2.3 step 5): shore that is coast with a channel ${
    100 * (1 - COAST_REVIEW_SHARE)
  }% of the width but not with ${
    100 * (1 + COAST_REVIEW_SHARE)
  }%. "included" is what the main width decides.
CREATE OR REPLACE TABLE coast_review_raw AS
SELECT true AS included, g FROM (${
    shore("ST_Difference(zm.g, zh.g)", "coastal_zone zm, coastal_zone_hi zh")
  })
UNION ALL
SELECT false AS included, g FROM (${
    shore("ST_Difference(zl.g, zm.g)", "coastal_zone zm, coastal_zone_lo zl")
  });

CREATE OR REPLACE TABLE coast_review_merged AS
SELECT included, unnest(ST_Dump(ST_LineMerge(ST_CollectionExtract(g, 2)))).geom AS g
FROM coast_review_raw;

${pieces("coast_review_merged", "coast_review_pieces", ["included"])}
CREATE OR REPLACE TABLE coast_review_m AS
SELECT ${hashId("r")} AS id, included, g
FROM coast_review_pieces
WHERE ST_Length(g) >= ${COAST_REVIEW_MIN_M} AND NOT ST_IsEmpty(to_out(g));

CREATE OR REPLACE TABLE coast_review AS
SELECT id, included,
  round(ST_Length(g))::INTEGER AS length_m,
  ST_AsGeoJSON(to_out(g))::VARCHAR AS geometry
FROM coast_review_m
ORDER BY id;
${coastDecisions(p)}
${pieces(edited ? "coast_edited" : "coast_merged", "coast_pieces")}
CREATE OR REPLACE TABLE coastline_out AS
SELECT ${hashId("c")} AS id,
  NULL::VARCHAR AS name, ST_Multi(to_out(g)) AS geom
FROM coast_pieces
WHERE NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * The author's decisions on review stretches (02 §1.10), applied to the
 * merged coast: a rejected stretch the rules include is cut out (with a
 * small margin for the rounding of the two computations), an accepted
 * stretch the rules leave out is added. The stretches are the ones of
 * `coast_review_m`, so a decision on a stretch that is not there changes
 * nothing. Table: `coast_edited`.
 */
function coastDecisions(p: SqlParams): string {
  const accepted = p.verdicts?.coastAccepted ?? [];
  const rejected = p.verdicts?.coastRejected ?? [];
  if (accepted.length === 0 && rejected.length === 0) return "";
  const q = BUFFER_QUAD_SEGMENTS;
  const cut =
    `SELECT COALESCE(ST_Union_Agg(ST_Buffer(g, ${COAST_DECISION_MARGIN_M}.0, ${q})), ${EMPTY_POLYGON}) AS g
  FROM coast_review_m WHERE included AND id IN (${list(rejected)})`;
  const kept = rejected.length === 0
    ? "SELECT g FROM coast_merged"
    : `SELECT unnest(ST_Dump(ST_CollectionExtract(ST_Difference(m.g, c.g), 2))).geom AS g
FROM coast_merged m, (${cut}) c`;
  const added = accepted.length === 0 ? "" : `
UNION ALL
SELECT g FROM coast_review_m WHERE NOT included AND id IN (${list(accepted)})`;
  return `
CREATE OR REPLACE TABLE coast_edited AS
${kept}${added};
`;
}

/** The review rows of the coastline, for the candidates file. */
export const coastReviewQuery =
  `SELECT id, included, length_m AS "lengthM", geometry FROM coast_review ORDER BY id;`;

/**
 * Water bodies (02 §1.9, `body_of_water`): named OSM water polygons of at
 * least 0.1 ha and the sea along the coast. Named river lines are not here:
 * the layer holds polygons only. Smaller named water and unnamed water of
 * 10 ha or more are review items (medium confidence), not in the layer
 * unless the author accepted them (02 §1.10).
 * Tables: `water_out`, `water_review`.
 */
export function waterSql(p: SqlParams): string {
  const accepted = p.verdicts?.waterAccepted ?? [];
  // Water the author accepted joins the layer, if it is one of the review items.
  const named = `w.name IS NOT NULL AND ST_Area(w.g) >= ${WATER_MIN_NAMED_M2}`;
  const included = accepted.length === 0
    ? named
    : `(${named} OR w.id IN (SELECT id FROM water_review WHERE id IN (${
      list(accepted)
    })))`;
  return `${preamble(p)}
CREATE OR REPLACE TABLE water_review AS
SELECT w.id, w.name, round(ST_Area(w.g))::BIGINT AS area_m2,
  ST_X(to_deg(ST_PointOnSurface(ST_Intersection(w.g, k.g)))) AS lon,
  ST_Y(to_deg(ST_PointOnSurface(ST_Intersection(w.g, k.g)))) AS lat
FROM osm_water w, clip k
WHERE ST_Intersects(w.g, k.g)
  AND ((w.name IS NOT NULL AND ST_Area(w.g) < ${WATER_MIN_NAMED_M2})
    OR (w.name IS NULL AND ST_Area(w.g) >= ${WATER_MIN_UNNAMED_M2}))
ORDER BY w.id;

CREATE OR REPLACE TABLE water_parts AS
SELECT w.id, w.name, ST_CollectionExtract(ST_Intersection(w.g, k.g), 3) AS g
FROM osm_water w, clip k
WHERE ${included}
  AND ST_Intersects(w.g, k.g)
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

/** The review rows of the water bodies, for the candidates file. */
export const waterReviewQuery =
  `SELECT id, name, area_m2 AS "areaM2", lon, lat FROM water_review ORDER BY id;`;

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

/**
 * Borders between divisions of game level 1 or 2 (02 §1.9, §2.3): the
 * boundary lines of the division polygons, on land only, minus the stretches
 * along the coast and minus the edge of the map. `file` holds the polygons cut
 * to the border plus a margin, so that the edge of the border only shows up
 * where a division really ends there. Needs the tables of `bordersSql`.
 * Table: `admin_border_{level}_out`.
 */
export function adminBorderSql(
  p: SqlParams,
  level: 1 | 2,
  file: string,
): string {
  const t = `admin_border_${level}`;
  return `${preamble(p)}
CREATE OR REPLACE TABLE ${t}_src AS
SELECT ST_MakeValid(to_m(geom)) AS g FROM ST_Read(${sqlString(file)});

CREATE OR REPLACE TABLE ${t}_lines AS
SELECT unnest(ST_Dump(ST_LineMerge(ST_CollectionExtract(
  ST_Intersection(ST_Difference(ST_Intersection(b.g, l.g), m.g), k.g), 2)))).geom AS g
FROM (SELECT ST_Union_Agg(ST_Boundary(g)) AS g FROM ${t}_src) b, land l, coast_mask m, clip k;

${pieces(`${t}_lines`, `${t}_pieces`)}
CREATE OR REPLACE TABLE ${t}_out AS
SELECT ${
    hashId(`ab${level}`)
  } AS id, NULL::VARCHAR AS name, ST_Multi(to_out(g)) AS geom
FROM ${t}_pieces
WHERE NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * Landmasses (02 §2.3): connected land inside the working frame, cut to the
 * border. Land in a hole of a larger landmass (an island in an inland sea)
 * joins that landmass. Needs `land` and `clip`.
 * Table: `landmass_out`.
 */
export function landmassSql(p: SqlParams): string {
  return `${preamble(p)}
CREATE OR REPLACE TABLE land_parts AS
SELECT row_number() OVER (ORDER BY ST_XMin(g), ST_YMin(g), ST_Area(g))::INTEGER AS n, g,
  ST_XMin(g) AS x0, ST_YMin(g) AS y0, ST_XMax(g) AS x1, ST_YMax(g) AS y1, ST_Area(g) AS area
FROM (SELECT unnest(ST_Dump(g)).geom AS g FROM land);

CREATE OR REPLACE TABLE land_roots AS
SELECT a.n, a.g, COALESCE((
  SELECT b.n FROM land_parts b
  WHERE b.n <> a.n AND b.area > a.area
    AND b.x0 <= a.x0 AND b.y0 <= a.y0 AND b.x1 >= a.x1 AND b.y1 >= a.y1
    AND ST_Contains(ST_MakePolygon(ST_ExteriorRing(b.g)), a.g)
  ORDER BY b.area DESC, b.n LIMIT 1), a.n) AS root
FROM land_parts a;

CREATE OR REPLACE TABLE land_masses AS
SELECT root, ST_Union_Agg(g) AS g FROM land_roots GROUP BY root;

CREATE OR REPLACE TABLE landmass_parts AS
SELECT ST_CollectionExtract(ST_Intersection(m.g, k.g), 3) AS g
FROM land_masses m, clip k WHERE ST_Intersects(m.g, k.g);

CREATE OR REPLACE TABLE landmass_out AS
SELECT ${hashId("l")} AS id, NULL::VARCHAR AS name,
  ST_Multi(ST_CollectionExtract(to_out(g), 3)) AS geom
FROM landmass_parts
WHERE NOT ST_IsEmpty(g) AND NOT ST_IsEmpty(to_out(g))
ORDER BY id;
`;
}

/**
 * Land coverage of the divisions of game levels (02 §1.11): the area of
 * divisions ∩ land ∩ border over the area of land ∩ border. Sea does not
 * count; foreign land inside the border does. `files` maps a game level to a
 * file of its division polygons. Needs `land` and `region`. Tables:
 * `admin_cover_land` and `admin_cover_{level}`. Read them with
 * `adminCoverageQuery`.
 */
export function adminCoverageSql(
  p: SqlParams,
  files: Readonly<Record<number, string>>,
): string {
  const tables = Object.keys(files).map(Number).sort((a, b) => a - b).map((
    level,
  ) =>
    `CREATE OR REPLACE TABLE admin_cover_${level} AS
SELECT ST_MakeValid(ST_Union_Agg(ST_MakeValid(to_m(geom)))) AS g FROM ST_Read(${
      sqlString(files[level]!)
    });`
  );
  return `${preamble(p)}
CREATE OR REPLACE TABLE admin_cover_land AS
SELECT ST_MakeValid(ST_Intersection(l.g, r.border)) AS g FROM land l, region r;
${tables.join("\n")}
`;
}

/**
 * One row per level: `level`, `covered` and `total` in square metres. `total`
 * is the land inside the border and is 0 when there is none.
 */
export function adminCoverageQuery(levels: readonly number[]): string {
  return [...levels].sort((a, b) => a - b).map((level) =>
    `SELECT ${level} AS level,
  COALESCE(ST_Area(ST_Intersection(d.g, w.g)), 0)::DOUBLE AS covered,
  ST_Area(w.g)::DOUBLE AS total
FROM admin_cover_${level} d, admin_cover_land w`
  ).join("\nUNION ALL\n") + "\nORDER BY level;\n";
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
