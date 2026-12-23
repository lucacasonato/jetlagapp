import type { BBoxDeg } from "@jetlag/maps-protocol";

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
   * Cuts the geometry of a GeoJSON sequence to the bbox, repairs it and
   * simplifies it by `simplifyM`. Features that end up empty are dropped.
   */
  clip(
    input: string,
    output: string,
    bbox: BBoxDeg,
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
    bbox: BBoxDeg,
    kind: "polygon" | "line",
    simplifyM: number,
  ): Promise<void> {
    // DuckDB can't read an empty file.
    if (await isEmptySeq(input)) {
      await Deno.writeTextFile(output, "");
      return;
    }
    const [x0, y0, x1, y1] = bbox;
    const env = `ST_MakeEnvelope(${x0}, ${y0}, ${x1}, ${y1})`;
    const extract = kind === "polygon" ? 3 : 2;
    const sql = `
LOAD spatial;
SET geometry_always_xy = true;
COPY (
  SELECT * EXCLUDE (geom, g), g AS geom FROM (
    SELECT *, ST_CollectionExtract(
      ST_SimplifyPreserveTopology(
        ST_Intersection(ST_MakeValid(geom), ${env}), ${simplifyM / M_PER_DEG}),
      ${extract}) AS g
    FROM ST_Read(${sqlString(input)})
    WHERE ST_Intersects(geom, ${env})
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
