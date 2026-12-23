// CLI for the symbols bucket.
//
//   deno task symbols:upload-js --dir apps/web/dist --bundle-id <id> [--keep] [--dry-run]
//
// Reads the bucket from SYMBOLS_ENDPOINT, SYMBOLS_BUCKET, SYMBOLS_REGION,
// SYMBOLS_ACCESS_KEY_ID and SYMBOLS_SECRET_ACCESS_KEY.
// TODO(CLI-01): the web build calls this after `vite build`, with
// `build.sourcemap: "hidden"`, and before it zips the bundle or deploys the
// Website.
// TODO(NAT-08): dSYM, R8 mapping and native symbol uploads, and offline
// native symbolication.
import { parseArgs } from "node:util";
import { S3SymbolStore, uploadSourceMaps } from "./upload.ts";

function env(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === "") {
    console.error(`symbolicate: ${name} is not set`);
    Deno.exit(1);
  }
  return value;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: Deno.args,
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      "bundle-id": { type: "string" },
      keep: { type: "boolean" },
      "dry-run": { type: "boolean" },
    },
  });
  const dir = values.dir;
  const bundleId = values["bundle-id"];
  if (positionals[0] !== "upload-js" || !dir || !bundleId) {
    console.error(
      "usage: symbolicate upload-js --dir <dist> --bundle-id <id> [--keep] [--dry-run]",
    );
    Deno.exit(2);
  }
  const dryRun = values["dry-run"] === true;
  const store = new S3SymbolStore({
    endpoint: dryRun ? "https://unused.invalid" : env("SYMBOLS_ENDPOINT"),
    bucket: dryRun ? "unused" : env("SYMBOLS_BUCKET"),
    region: Deno.env.get("SYMBOLS_REGION") ?? "auto",
    accessKeyId: dryRun ? "unused" : env("SYMBOLS_ACCESS_KEY_ID"),
    secretAccessKey: dryRun ? "unused" : env("SYMBOLS_SECRET_ACCESS_KEY"),
  });
  const result = await uploadSourceMaps({
    dir,
    bundleId,
    store,
    remove: values.keep !== true,
    dryRun,
  });
  for (const key of result.uploaded) {
    console.log(`${dryRun ? "would put" : "put"} ${key}`);
  }
  if (result.stripped.length > 0) {
    console.log(
      `removed source map comments from ${result.stripped.length} files`,
    );
  }
}

if (import.meta.main) await main();
