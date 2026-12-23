import type { BBoxDeg } from "@jetlag/maps-protocol";
import { type FeatureTools, ProcessFeatureTools } from "./features/tools.ts";

/** What the build needs from the command-line tools. Tests replace it with a fake. */
export interface Tools {
  /** When the OSM data of the file was valid (the PBF header's replication timestamp). */
  replicationTimestamp(pbf: string): Promise<Temporal.Instant>;
  /** Cuts `input` to the bbox, keeping complete ways. */
  clip(input: string, output: string, bbox: BBoxDeg): Promise<void>;
  /** The trivial layer step: the number of `railway=station` features. */
  countRailStations(pbf: string, scratchDir: string): Promise<number>;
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

  async countRailStations(pbf: string, scratchDir: string): Promise<number> {
    const filtered = `${scratchDir}/stations.osm.pbf`;
    const seq = `${scratchDir}/stations.geojsonseq`;
    await exec("osmium", [
      "tags-filter",
      "--overwrite",
      "-o",
      filtered,
      pbf,
      "nwr/railway=station",
    ]);
    await exec("osmium", [
      "export",
      "--overwrite",
      "-f",
      "geojsonseq",
      "-o",
      seq,
      filtered,
    ]);
    // DuckDB can't read an empty file.
    if ((await Deno.stat(seq)).size === 0) return 0;
    const { stdout } = await exec("duckdb", [
      "-json",
      "-c",
      `LOAD spatial; SELECT count(*)::INTEGER AS n FROM ST_Read('${seq}')`,
    ]);
    const rows = JSON.parse(stdout) as { n: number }[];
    return rows[0]?.n ?? 0;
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
