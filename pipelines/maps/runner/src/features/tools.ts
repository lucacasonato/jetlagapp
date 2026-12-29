import { type ClipArea, type ClipPolygon, LINE_TOLERANCE_M } from "@jetlag/geo";
import type { BBoxDeg } from "@jetlag/maps-protocol";
import { multiPolygonWkt } from "../physical/geometry.ts";
import { duckdbPreamble } from "../resources.ts";

/** What a layer is cut to: a box, or a polygon (WKT in lon/lat) inside the box. */
export type ClipTarget = BBoxDeg | { bbox: BBoxDeg; wkt: string };

/**
 * The target for the border (`polygons = area.border`) or the part of it where
 * features exist (`area.featureArea`). A box border keeps the box.
 */
export function clipTargetOf(
  area: ClipArea,
  polygons: readonly ClipPolygon[],
): ClipTarget {
  if (!area.drawn && polygons === area.border) return area.bbox as BBoxDeg;
  return { bbox: area.bbox as BBoxDeg, wkt: multiPolygonWkt(polygons) };
}

/** What the feature step needs from the command-line tools. Tests replace it. */
export interface FeatureTools {
  /**
   * Filters the OSM file by `expressions` (`osmium tags-filter` syntax), cuts
   * the result to the bbox keeping complete multipolygons, and writes it as a
   * GeoJSON sequence with `@type` and `@id`. `tags` limits the tags exported
   * (all when omitted) and `polygonsOnly` drops points and lines. Returns the
   * path of the sequence, inside `scratchDir`.
   */
  exportOsm(
    source: string,
    scratchDir: string,
    name: string,
    bbox: BBoxDeg,
    expressions: readonly string[],
    options?: { tags?: readonly string[]; polygonsOnly?: boolean },
  ): Promise<string>;
  /**
   * Cuts the geometry of a GeoJSON sequence to the target (a box or the
   * drawn border), repairs it and simplifies it by `simplifyM`. Lines within
   * 1 m of the edge stay. Features that end up empty are dropped.
   */
  clip(
    input: string,
    output: string,
    target: ClipTarget,
    kind: "polygon" | "line",
    simplifyM: number,
  ): Promise<void>;
  /** Writes a FlatGeobuf file with a packed R-tree from a GeoJSON sequence. */
  toFlatGeobuf(
    input: string,
    output: string,
    layer: string,
    kind: "polygon" | "line",
  ): Promise<void>;
}

type Exec = (
  command: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string }>;

const M_PER_DEG = 111_320;

/** osmium writes a lone newline when nothing matched. */
async function isEmptySeq(path: string): Promise<boolean> {
  if ((await Deno.stat(path)).size > 16) return false;
  const text = await Deno.readTextFile(path);
  return text.replaceAll("\x1e", "").trim() === "";
}
const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

export class ProcessFeatureTools implements FeatureTools {
  readonly #exec: Exec;
  constructor(exec: Exec) {
    this.#exec = exec;
  }

  async exportOsm(
    source: string,
    scratchDir: string,
    name: string,
    bbox: BBoxDeg,
    expressions: readonly string[],
    options: { tags?: readonly string[]; polygonsOnly?: boolean } = {},
  ): Promise<string> {
    const filtered = `${scratchDir}/${name}.filtered.osm.pbf`;
    const cut = `${scratchDir}/${name}.cut.osm.pbf`;
    const out = `${scratchDir}/${name}.geojsonseq`;
    await this.#exec("osmium", [
      "tags-filter",
      "--overwrite",
      "-o",
      filtered,
      source,
      ...expressions,
    ]);
    // `smart` keeps whole multipolygons and boundaries that touch the box, so
    // a park or a canton that sticks out of the border still assembles.
    await this.#exec("osmium", [
      "extract",
      "--overwrite",
      "--strategy=smart",
      "-S",
      "types=multipolygon,boundary",
      `--bbox=${bbox.join(",")}`,
      "-o",
      cut,
      filtered,
    ]);
    const args = [
      "export",
      "--overwrite",
      "-f",
      "geojsonseq",
      `--geometry-types=${
        options.polygonsOnly ? "polygon" : "point,linestring,polygon"
      }`,
      "--attributes=type,id",
    ];
    const { tags } = options;
    if (tags) {
      const config = `${scratchDir}/${name}.export.json`;
      await Deno.writeTextFile(
        config,
        JSON.stringify({ include_tags: [...tags] }),
      );
      args.push("-c", config);
    }
    await this.#exec("osmium", [...args, "-o", out, cut]);
    return out;
  }

  async clip(
    input: string,
    output: string,
    target: ClipTarget,
    kind: "polygon" | "line",
    simplifyM: number,
  ): Promise<void> {
    // DuckDB can't read an empty file.
    if (await isEmptySeq(input)) {
      await Deno.writeTextFile(output, "");
      return;
    }
    const env = Array.isArray(target)
      ? `ST_MakeEnvelope(${target.join(", ")})`
      : kind === "line"
      ? `ST_Buffer(ST_MakeValid(ST_GeomFromText(${
        sqlString((target as { wkt: string }).wkt)
      })), ${LINE_TOLERANCE_M / M_PER_DEG})`
      : `ST_MakeValid(ST_GeomFromText(${
        sqlString((target as { wkt: string }).wkt)
      }))`;
    const extract = kind === "polygon" ? 3 : 2;
    const sql = `${await duckdbPreamble()}
LOAD spatial;
SET geometry_always_xy = true;
COPY (
  SELECT * EXCLUDE (geom, g), g AS geom FROM (
    SELECT * EXCLUDE (clip_area), ST_CollectionExtract(
      ST_SimplifyPreserveTopology(
        ST_Intersection(ST_MakeValid(geom), clip_area), ${
      simplifyM / M_PER_DEG
    }),
      ${extract}) AS g
    FROM ST_Read(${sqlString(input)}), (SELECT ${env} AS clip_area)
    WHERE ST_Intersects(geom, clip_area)
  ) WHERE NOT ST_IsEmpty(g)
) TO ${sqlString(output)}
  WITH (FORMAT GDAL, DRIVER 'GeoJSONSeq');`;
    await this.#exec("duckdb", ["-c", sql]);
  }

  async toFlatGeobuf(
    input: string,
    output: string,
    layer: string,
    kind: "polygon" | "line",
  ): Promise<void> {
    await Deno.remove(output).catch(() => {});
    await this.#exec("ogr2ogr", [
      "-f",
      "FlatGeobuf",
      "-nln",
      layer,
      "-nlt",
      kind === "polygon" ? "MULTIPOLYGON" : "MULTILINESTRING",
      "-lco",
      "SPATIAL_INDEX=YES",
      output,
      input,
    ]);
  }
}
