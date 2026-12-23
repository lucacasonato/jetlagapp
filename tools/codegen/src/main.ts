// Usage: deno task bridge:native [--check]
//
// Writes the Swift and Kotlin bridge types from
// packages/bridge/schema/bridge.schema.json. With --check, fails when a
// committed file differs from what the schema generates.
import { parseArgs } from "node:util";
import { generateBridgeTypes, SchemaError } from "./index.ts";

const SCHEMA = "packages/bridge/schema/bridge.schema.json";
const OUTPUTS = {
  swift: "apps/ios/App/App/Bridge/BridgeTypes.generated.swift",
  kotlin:
    "apps/android/app/src/main/java/dev/lcas/jetlagapp/bridge/BridgeTypes.generated.kt",
} as const;

const { values } = parseArgs({
  args: Deno.args,
  options: { check: { type: "boolean", default: false } },
});

let files;
try {
  files = generateBridgeTypes(await Deno.readTextFile(SCHEMA));
} catch (error) {
  if (!(error instanceof SchemaError)) throw error;
  console.error(`${SCHEMA}: ${error.message}`);
  Deno.exit(1);
}

const stale: string[] = [];
for (const [name, path] of Object.entries(OUTPUTS)) {
  const text = files[name as keyof typeof OUTPUTS];
  if (values.check) {
    let current: string | undefined;
    try {
      current = await Deno.readTextFile(path);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    if (current !== text) stale.push(path);
  } else {
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(path, text);
  }
}
if (stale.length > 0) {
  console.error(
    `out of date, run \`deno task bridge:native\`:\n  ${stale.join("\n  ")}`,
  );
  Deno.exit(1);
}
console.log(
  values.check
    ? "bridge native types are up to date"
    : "wrote bridge native types",
);
