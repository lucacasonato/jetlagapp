// Runs the self-test with the real tools. It needs them on the PATH and the
// permission to run them, so it is skipped in CI (which has neither). Run it
// with the tools of the image (or a machine that has them):
//   deno test -A pipelines/maps/runner/src/selftest.test.ts
import { selftest } from "./selftest.ts";
import { ProcessTools } from "./tools.ts";

const COMMANDS = [
  "osmium",
  "duckdb",
  "ogr2ogr",
  "gdalwarp",
  "gdalbuildvrt",
  "pmtiles",
  "tippecanoe",
];

async function toolsAvailable(): Promise<boolean> {
  for (const command of COMMANDS) {
    const permission = await Deno.permissions.query({ name: "run", command });
    if (permission.state !== "granted") return false;
  }
  const versions = await new ProcessTools().versions();
  return Object.values(versions).every((v) => v !== "missing" && v !== "error");
}

Deno.test({
  name: "the self-test builds the fixture maps with the real tools",
  ignore: !(await toolsAvailable()),
  fn: async () => {
    const lines: string[] = [];
    await selftest(
      new URL("../fixtures", import.meta.url).pathname,
      (line) => lines.push(line),
    );
    if (
      !lines.some((l) => l.startsWith("physical selftest ok")) ||
      !lines.at(-1)?.startsWith("clip selftest ok")
    ) {
      throw new Error(lines.at(-1));
    }
  },
});
