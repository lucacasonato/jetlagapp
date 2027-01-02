import type { BBoxDeg } from "@jetlag/maps-protocol";
import { readSeq } from "./features/seq.ts";
import { type FeatureTools, ProcessFeatureTools } from "./features/tools.ts";
import { duckdbPreamble } from "./resources.ts";
import { download } from "./sources.ts";

/** A GLO-30 tile is about 40 MB; anything far larger is not one. */
const DEM_TILE_MAX_BYTES = 256 * 1024 * 1024;

/** What the build needs from the command-line tools. Tests replace it with a fake. */
export interface Tools {
  /** When the OSM data of the file was valid (the PBF header's replication timestamp). */
  replicationTimestamp(pbf: string): Promise<Temporal.Instant>;
  /** Cuts `input` to the bbox, keeping complete ways. */
  clip(input: string, output: string, bbox: BBoxDeg): Promise<void>;
  /**
   * Writes the transit objects of a clipped extract as OPL text and returns
   * its path: stops, stop areas, route and route_master relations, and what
   * they reference (member nodes and ways, and the nodes of those ways).
   */
  exportTransit(pbf: string, scratchDir: string): Promise<string>;
  /** Cuts a PMTiles basemap (local file or URL) to the bbox. */
  basemapExtract(
    source: string,
    output: string,
    bbox: BBoxDeg,
    maxZoom: number,
  ): Promise<void>;
  /** Versions of every tool in the image. */
  versions(): Promise<Record<string, string>>;
  /** MAP-04a: admin divisions and point categories. */
  readonly features: FeatureTools;

  // ---- Physical layers (MAP-04b) ----

  /**
   * Cuts `input` to the bbox. `smart` also keeps every relation of
   * `relationTypes` (default: multipolygons) that touches the bbox complete,
   * so lakes that cross the edge stay whole.
   */
  extract(
    input: string,
    output: string,
    bbox: BBoxDeg,
    strategy: "complete_ways" | "smart",
    relationTypes?: readonly string[],
  ): Promise<void>;
  /**
   * Selects OSM objects with `osmium tags-filter` expressions and writes them as
   * newline-delimited GeoJSON features with ids such as `w123` or `a456`
   * (areas). Returns the number of features.
   */
  osmExport(
    input: string,
    output: string,
    options: ExportOptions,
  ): Promise<number>;
  /** Writes the polygons of a land polygon file (zip) that touch the bbox as FlatGeobuf. */
  cutLand(source: string, output: string, bbox: BBoxDeg): Promise<void>;
  /** Runs a DuckDB script against a database file and returns what it prints. */
  duckdb(run: DuckdbRun): Promise<string>;
  /** Reads every feature of a layer file (FlatGeobuf). */
  readLayer(path: string): Promise<LayerRow[]>;
  /** Samples a Web Mercator window of the elevation source. Metres, row by row. */
  elevation(request: ElevationRequest): Promise<Float32Array>;
}

/** One feature of a layer file: what the feature index measures to. */
export interface LayerRow {
  id: string;
  name?: string;
  /** GeoJSON, `[lon, lat]` degrees, rings closed. */
  geometry:
    | {
      type: "MultiLineString";
      coordinates: [number, number][][];
    }
    | {
      type: "MultiPolygon";
      coordinates: [number, number][][][];
    };
}

export interface ExportOptions {
  /** `tags-filter` expressions, for example `a/natural=water`. */
  filters: readonly string[];
  geometry: "linestring" | "polygon";
  scratchDir: string;
}

export interface DuckdbRun {
  database: string;
  script: string;
  /** Print the result as JSON. */
  json?: boolean;
}

export interface ElevationRequest {
  /** GLO-30 tiles (paths or URLs). Empty: all sea level. */
  sources: readonly string[];
  /** `[minX, minY, maxX, maxY]` in EPSG:3857. */
  extent: readonly [number, number, number, number];
  width: number;
  height: number;
  resampling: "bilinear" | "average";
  scratchDir: string;
}

export class ToolError extends Error {
  readonly tool: string;
  readonly exitCode: number;
  /** Last lines of stderr. For the pipeline's own log, never sent to the api. */
  readonly stderrTail: string;
  constructor(tool: string, exitCode: number, stderrTail: string) {
    super(`${tool} exited with code ${exitCode}`);
    this.name = "ToolError";
    this.tool = tool;
    this.exitCode = exitCode;
    this.stderrTail = stderrTail;
  }
}

const TRACE = (() => {
  try {
    return Deno.env.get("TOOL_TRACE") === "1";
  } catch {
    return false;
  }
})();

/**
 * The last lines a failed tool printed. Some tools report errors on stdout,
 * not stderr (`pmtiles` logs through Go's `log` to stdout), so both are read:
 * stderr first, then stdout, and the last lines of the two together.
 */
export function tailOf(stderr: string, stdout: string): string {
  const lines = (text: string) => text.split(/[\r\n]+/).filter(Boolean);
  return [...lines(stderr), ...lines(stdout)].slice(-8).join("\n");
}

export async function exec(
  command: string,
  args: string[],
  env?: Record<string, string>,
  cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
  let output: Deno.CommandOutput;
  const started = performance.now();
  try {
    output = await new Deno.Command(command, {
      args,
      ...(env ? { env } : {}),
      ...(cwd ? { cwd } : {}),
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new ToolError(command, 127, "command not found");
    }
    throw error;
  }
  if (TRACE) {
    // For profiling builds: which tool ran how long. Never on in tests.
    console.error(JSON.stringify({
      event: "tool.exec",
      command,
      what: args.filter((a) => !a.startsWith("-")).slice(0, 3).join(" ")
        .slice(-160),
      ms: Math.round(performance.now() - started),
      ...(output.success ? {} : {
        exit: output.code,
        stderr: new TextDecoder().decode(output.stderr).slice(-600),
        stdout: new TextDecoder().decode(output.stdout).slice(-600),
      }),
    }));
  }
  const decoder = new TextDecoder();
  const stdout = decoder.decode(output.stdout);
  const stderr = decoder.decode(output.stderr);
  if (!output.success) {
    throw new ToolError(command, output.code, tailOf(stderr, stdout));
  }
  return { stdout, stderr };
}

const ROUTE_VALUES =
  "train,subway,light_rail,tram,bus,trolleybus,ferry,monorail,funicular";

/** `osmium tags-filter` expressions for the transit layer (02 §1.5). */
export const TRANSIT_FILTER = [
  "nwr/railway=station,halt,tram_stop",
  "nwr/public_transport=station",
  "nwr/highway=bus_stop",
  "nwr/amenity=bus_station,ferry_terminal",
  "nwr/aerialway=station",
  "r/public_transport=stop_area",
  `r/route=${ROUTE_VALUES}`,
  `r/route_master=${ROUTE_VALUES}`,
];

const sqlLiteral = (s: string) => `'${s.replaceAll("'", "''")}'`;

const bboxArg = (b: BBoxDeg) => b.join(",");

/** Numbers the script files, so that no file name is reused within a build. */
let scripts = 0;

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Number of lines of a (possibly very large) file. */
async function countLines(path: string): Promise<number> {
  let lines = 0;
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) {
    for (const byte of chunk) if (byte === 10) lines++;
  }
  return lines;
}

export class ProcessTools implements Tools {
  readonly features: FeatureTools = new ProcessFeatureTools(exec);

  async replicationTimestamp(pbf: string): Promise<Temporal.Instant> {
    const header = await exec("osmium", [
      "fileinfo",
      "-g",
      "header.option.osmosis_replication_timestamp",
      pbf,
    ]);
    let text = header.stdout.trim();
    if (text === "") {
      // No replication header: fall back to the newest object. This reads the whole file.
      const data = await exec("osmium", [
        "fileinfo",
        "-e",
        "-g",
        "data.timestamp.last",
        pbf,
      ]);
      text = data.stdout.trim();
    }
    return Temporal.Instant.from(text);
  }

  async clip(input: string, output: string, bbox: BBoxDeg): Promise<void> {
    await exec("osmium", [
      "extract",
      `--bbox=${bboxArg(bbox)}`,
      "--strategy=complete_ways",
      "--overwrite",
      "-o",
      output,
      input,
    ]);
  }

  async exportTransit(pbf: string, scratchDir: string): Promise<string> {
    const filtered = `${scratchDir}/transit.osm.pbf`;
    const opl = `${scratchDir}/transit.opl`;
    await exec("osmium", [
      "tags-filter",
      "--overwrite",
      "-o",
      filtered,
      pbf,
      ...TRANSIT_FILTER,
    ]);
    await exec("osmium", [
      "cat",
      "--overwrite",
      "-f",
      "opl",
      "-o",
      opl,
      filtered,
    ]);
    return opl;
  }

  async basemapExtract(
    source: string,
    output: string,
    bbox: BBoxDeg,
    maxZoom: number,
  ): Promise<void> {
    await Deno.remove(output).catch(() => {});
    await exec("pmtiles", [
      "extract",
      source,
      output,
      `--bbox=${bboxArg(bbox)}`,
      `--maxzoom=${maxZoom}`,
    ]);
  }

  async extract(
    input: string,
    output: string,
    bbox: BBoxDeg,
    strategy: "complete_ways" | "smart",
    relationTypes: readonly string[] = ["multipolygon"],
  ): Promise<void> {
    await exec("osmium", [
      "extract",
      `--bbox=${bboxArg(bbox)}`,
      `--strategy=${strategy}`,
      ...(strategy === "smart"
        ? ["-S", `types=${relationTypes.join(",")}`]
        : []),
      "--overwrite",
      "-o",
      output,
      input,
    ]);
  }

  async osmExport(
    input: string,
    output: string,
    options: ExportOptions,
  ): Promise<number> {
    const filtered = `${output}.osm.pbf`;
    // Closed ways stay lines unless the export is of polygons.
    const config = `${options.scratchDir}/export-${options.geometry}.json`;
    await Deno.writeTextFile(
      config,
      JSON.stringify(
        options.geometry === "linestring"
          ? { linear_tags: true, area_tags: false }
          : {},
      ),
    );
    await exec("osmium", [
      "tags-filter",
      "--overwrite",
      "-o",
      filtered,
      input,
      ...options.filters,
    ]);
    await exec("osmium", [
      "export",
      "--overwrite",
      "-c",
      config,
      "-f",
      "geojsonseq",
      "-x",
      "print_record_separator=false",
      "--add-unique-id=type_id",
      `--geometry-types=${options.geometry}`,
      "-o",
      output,
      filtered,
    ]);
    await Deno.remove(filtered);
    return await countLines(output);
  }

  async cutLand(source: string, output: string, bbox: BBoxDeg): Promise<void> {
    const [minLon, minLat, maxLon, maxLat] = bbox;
    await exec("ogr2ogr", [
      "-f",
      "FlatGeobuf",
      "-nlt",
      "PROMOTE_TO_MULTI",
      "-spat",
      String(minLon),
      String(minLat),
      String(maxLon),
      String(maxLat),
      "-overwrite",
      output,
      // The README of the zip names the shapefile.
      `/vsizip/${source}/land-polygons-split-4326/land_polygons.shp`,
    ]);
  }

  async duckdb(run: DuckdbRun): Promise<string> {
    // The first table the script makes names the file, for the tool trace.
    const label =
      /CREATE (?:OR REPLACE )?(?:TEMP )?TABLE (\w+)/i.exec(run.script)
        ?.[1] ?? "q";
    const file = `${run.database}.${++scripts}.${label}.sql`;
    await Deno.writeTextFile(file, (await duckdbPreamble()) + run.script);
    try {
      // GDAL writes next to its working directory when it creates a FlatGeobuf
      // file with an index, so that has to be somewhere we may write.
      const { stdout } = await exec(
        "duckdb",
        [
          run.database,
          "-bail",
          ...(run.json ? ["-json"] : []),
          "-f",
          file,
        ],
        undefined,
        run.database.slice(0, run.database.lastIndexOf("/")) || "/",
      );
      return stdout;
    } finally {
      await Deno.remove(file).catch(() => {});
    }
  }

  async readLayer(path: string): Promise<LayerRow[]> {
    const out = `${path}.read.geojsonseq`;
    const dir = path.slice(0, path.lastIndexOf("/")) || "/";
    // GDAL writes GeoJSON text sequences, one feature per line, geometry in degrees.
    const script = `${await duckdbPreamble()}LOAD spatial;
SET geometry_always_xy = true;
COPY (SELECT * FROM ST_Read(${sqlLiteral(path)})) TO ${
      sqlLiteral(out)
    } WITH (FORMAT GDAL, DRIVER 'GeoJSONSeq');`;
    await exec("duckdb", ["-bail", "-c", script], undefined, dir);
    const rows: LayerRow[] = [];
    try {
      for await (const { geometry, properties } of readSeq(out)) {
        rows.push({
          id: String(properties.id),
          ...(typeof properties.name === "string"
            ? { name: properties.name }
            : {}),
          geometry: geometry as unknown as LayerRow["geometry"],
        });
      }
    } finally {
      await Deno.remove(out).catch(() => {});
    }
    return rows;
  }

  async elevation(request: ElevationRequest): Promise<Float32Array> {
    const pixels = request.width * request.height;
    if (request.sources.length === 0) return new Float32Array(pixels);
    const dir = request.scratchDir;
    const vrt = `${dir}/dem.vrt`;
    if (!await exists(vrt)) {
      // Every window reads the same few tiles (about 40 MB each), so they are
      // fetched once instead of by range in every gdalwarp.
      const local = await Promise.all(
        request.sources.map(async (s, i) => {
          if (!s.startsWith("http")) return s;
          const path = `${dir}/dem-source-${i}.tif`;
          await download(s, path, {
            maxBytes: DEM_TILE_MAX_BYTES,
            source: "dem",
          });
          return path;
        }),
      );
      const list = `${dir}/dem-sources.txt`;
      await Deno.writeTextFile(list, local.join("\n") + "\n");
      await exec("gdalbuildvrt", ["-q", "-input_file_list", list, vrt]);
    }
    // A new directory per window: the output is never created over a deleted file.
    const windowDir = await Deno.makeTempDir({ dir, prefix: "window-" });
    const out = `${windowDir}/dem.bin`;
    await exec("gdalwarp", [
      "-overwrite",
      "-t_srs",
      "EPSG:3857",
      "-te",
      ...request.extent.map(String),
      "-ts",
      String(request.width),
      String(request.height),
      "-r",
      request.resampling,
      "-ot",
      "Float32",
      "-dstnodata",
      "-9999",
      "-of",
      "ENVI",
      vrt,
      out,
    ]);
    const bytes = await Deno.readFile(out);
    await Deno.remove(windowDir, { recursive: true });
    if (bytes.length !== pixels * 4) {
      throw new ToolError("gdalwarp", 0, "unexpected raster size");
    }
    // ENVI float32 is little endian on the machines we run on (header: byte order = 0).
    return new Float32Array(bytes.slice().buffer);
  }

  async versions(): Promise<Record<string, string>> {
    const probe = async (
      name: string,
      command: string,
      args: string[],
    ): Promise<[string, string]> => {
      try {
        const { stdout, stderr } = await exec(command, args);
        return [name, (stdout || stderr).split("\n")[0]!.trim()];
      } catch (error) {
        return [name, error instanceof ToolError ? "missing" : "error"];
      }
    };
    return Object.fromEntries(
      await Promise.all([
        probe("osmium", "osmium", ["--version"]),
        probe("gdal", "ogr2ogr", ["--version"]),
        probe("duckdb", "duckdb", ["--version"]),
        probe("tippecanoe", "tippecanoe", ["--version"]),
        probe("pmtiles", "pmtiles", ["version"]),
        probe("gdalwarp", "gdalwarp", ["--version"]),
      ]),
    );
  }
}
