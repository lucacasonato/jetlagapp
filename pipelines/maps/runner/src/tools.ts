import type { BBoxDeg } from "@jetlag/maps-protocol";
import { type FeatureTools, ProcessFeatureTools } from "./features/tools.ts";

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

async function exec(
  command: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  let output: Deno.CommandOutput;
  try {
    output = await new Deno.Command(command, {
      args,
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
  const decoder = new TextDecoder();
  const stdout = decoder.decode(output.stdout);
  const stderr = decoder.decode(output.stderr);
  if (!output.success) {
    throw new ToolError(
      command,
      output.code,
      stderr.split(/[\r\n]+/).filter(Boolean).slice(-8).join("\n"),
    );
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

const bboxArg = (b: BBoxDeg) => b.join(",");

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
      ]),
    );
  }
}
