import { ClipArea } from "@jetlag/geo";
import { assert, assertEquals } from "@std/assert";
import { clipTargetOf, ProcessFeatureTools } from "./tools.ts";

const BBOX = [7.4, 43.7, 7.5, 43.8] as const;
const SQUARE = [[7.4, 43.7], [7.5, 43.7], [7.5, 43.8], [7.4, 43.8]] as [
  number,
  number,
][];

const drawn = new ClipArea({
  bbox: BBOX,
  shapes: [
    { mode: "add", ring: SQUARE },
    {
      mode: "subtract",
      ring: [[7.44, 43.74], [7.46, 43.74], [7.46, 43.76], [7.44, 43.76]],
    },
  ],
});

/** The DuckDB script that `clip` runs for a target and kind. */
async function script(
  area: ClipArea,
  kind: "line" | "polygon",
): Promise<string> {
  const dir = await Deno.makeTempDir();
  try {
    const input = `${dir}/in.geojsonseq`;
    await Deno.writeTextFile(
      input,
      '{"type":"Feature","properties":{},"geometry":null}\n'.repeat(2),
    );
    let sql = "";
    const tools = new ProcessFeatureTools((_command, args) => {
      sql = args[args.indexOf("-c") + 1]!;
      return Promise.resolve({ stdout: "", stderr: "" });
    });
    await tools.clip(
      input,
      `${dir}/out.geojsonseq`,
      clipTargetOf(area, area.border),
      kind,
      1,
    );
    return sql;
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("clip: a map without a drawn border is cut to its box, as before", async () => {
  const sql = await script(new ClipArea({ bbox: BBOX }), "polygon");
  assert(sql.includes("ST_MakeEnvelope(7.4, 43.7, 7.5, 43.8)"));
  assert(!sql.includes("ST_GeomFromText"));
});

Deno.test("clip: a drawn border with a cut-out is cut as a polygon with a hole", async () => {
  const sql = await script(drawn, "polygon");
  assert(sql.includes("ST_GeomFromText('MULTIPOLYGON (((7.4 43.7"));
  // The border and its hole: two rings.
  assertEquals(
    sql.match(/MULTIPOLYGON \(\(\(.*?\)\)\)/)![0].split("), (").length,
    2,
  );
  assert(!sql.includes("ST_Buffer"));
});

Deno.test("clip: lines get 1 m on the border, so a line that follows it stays", async () => {
  const sql = await script(drawn, "line");
  assert(sql.includes("ST_Buffer(ST_MakeValid(ST_GeomFromText("));
  assert(sql.includes("0.00000898"));
});
