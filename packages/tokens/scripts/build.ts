// Builds every output from src/tokens and icons/.
//   node scripts/build.ts          write dist/ and src/generated/
//   node scripts/build.ts --check  fail if src/generated/ is out of date
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { emitCss, emitFontsCss, emitTs } from "./emit-web.ts";
import { emitSwift } from "./emit-swift.ts";
import { emitKotlin } from "./emit-kotlin.ts";
import { buildIcons } from "./icons.ts";
import { resolveAll } from "./resolve.ts";
import { loadSource } from "./source.ts";

export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Paths below this prefix are committed because other packages import them. */
export const COMMITTED_PREFIX = "src/generated/";

/** Every output, keyed by path relative to the package root. */
export async function buildAll(
  root: string = packageRoot,
): Promise<Map<string, string>> {
  const tree = loadSource(join(root, "src/tokens"));
  const resolved = await resolveAll(tree);
  const icons = buildIcons(join(root, "icons"));
  const kotlin = emitKotlin(resolved);

  const out = new Map<string, string>();
  out.set("dist/tokens.css", emitCss(resolved));
  out.set("dist/fonts.css", emitFontsCss());
  out.set("dist/swift/WaypointTokens.swift", emitSwift(resolved));
  out.set("dist/kotlin/WaypointTokens.kt", kotlin.kt);
  out.set("dist/android/values/colors.xml", kotlin.colors);
  out.set("dist/android/values-night/colors.xml", kotlin.colorsNight);
  for (const [path, content] of icons.files) out.set(`dist/${path}`, content);
  out.set("src/generated/tokens.ts", emitTs(resolved));
  out.set("src/generated/icon-names.ts", icons.names);
  return out;
}

function write(root: string, outputs: Map<string, string>): void {
  for (const [path, content] of outputs) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outputs = await buildAll();
  if (process.argv.includes("--check")) {
    const stale: string[] = [];
    for (const [path, content] of outputs) {
      if (!path.startsWith(COMMITTED_PREFIX)) continue;
      let current = "";
      try {
        current = readFileSync(join(packageRoot, path), "utf8");
      } catch {
        // missing file counts as stale
      }
      if (current !== content) stale.push(path);
    }
    if (stale.length > 0) {
      console.error(
        `Out of date, run "pnpm --filter @jetlag/tokens build":\n${
          stale.join("\n")
        }`,
      );
      process.exit(1);
    }
  } else {
    write(packageRoot, outputs);
    console.log(`Wrote ${outputs.size} files`);
  }
}
