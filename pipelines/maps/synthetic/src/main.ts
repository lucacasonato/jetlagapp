// CLI: deno run --allow-write pipelines/maps/synthetic/src/main.ts \
//   --preset small|japan|all [--seed 1] [--out ./out]
import { generateSyntheticMap, type PresetName, PRESETS } from "./mod.ts";

function arg(name: string, fallback: string): string {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 && Deno.args[i + 1] !== undefined
    ? Deno.args[i + 1]!
    : fallback;
}

const which = arg("preset", "all");
const seed = arg("seed", "1");
const out = arg("out", "./out");
const presets = which === "all"
  ? (Object.keys(PRESETS) as PresetName[])
  : [which as PresetName];

for (const preset of presets) {
  if (!(preset in PRESETS)) {
    console.error(`unknown preset: ${preset}`);
    Deno.exit(2);
  }
  const map = await generateSyntheticMap({ preset, seed });
  for (const f of map.files) {
    const path = `${out}/${f.key}`;
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await Deno.writeFile(path, f.bytes);
  }
  console.log(
    `${preset}: ${map.manifest.mapVersionId} stations=${map.bundle.stats.stationCount} ` +
      `bundle=${map.bundleBytes} bytes`,
  );
}
