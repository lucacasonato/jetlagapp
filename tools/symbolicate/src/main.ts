// CLI for the symbols bucket and for native crash symbolication (05 §9.4).
//
//   deno task symbols:upload-js --dir apps/web/dist --bundle-id <id> [--keep] [--dry-run]
//   deno task symbols:upload-ios --dsym build/store/JetLag.app.dSYM.zip --build <n> [--dry-run]
//   deno task symbols:upload-android --mapping mapping.txt --build <n> [--native-symbols <zip>] [--dry-run]
//   deno task symbols:resolve --report report.json (--fetch | --dsym <dSYM>... | --mapping <file>)
//
// The uploads read the bucket from SYMBOLS_ENDPOINT, SYMBOLS_BUCKET,
// SYMBOLS_REGION, SYMBOLS_ACCESS_KEY_ID and SYMBOLS_SECRET_ACCESS_KEY.
// `resolve` takes the JSON of `GET /admin/errors/{fingerprint}` (or a bare
// report). `--fetch` reads the build's symbols from the bucket (same
// variables, read access); `--dsym` and `--mapping` use local files, such as
// the ones a local build produced. iOS needs Xcode's `atos` and `dwarfdump`.
// The web build calls `upload-js`: `pnpm --filter @jetlag/web run build:release`
// builds with `build.sourcemap: "hidden"`, runs it, and checks that no map is
// left, before the bundle is zipped or the Website deployed (apps/web/README.md).
import { parseArgs } from "node:util";
import {
  fetchSymbols,
  formatFrame,
  reportFromJson,
  symbolicateReport,
  type Symbols,
  uploadAndroidSymbols,
  uploadIosSymbols,
} from "./native.ts";
import { S3SymbolStore, uploadSourceMaps } from "./upload.ts";

function env(name: string): string {
  const value = Deno.env.get(name);
  if (value === undefined || value === "") {
    console.error(`symbolicate: ${name} is not set`);
    Deno.exit(1);
  }
  return value;
}

function storeFor(dryRun: boolean): S3SymbolStore {
  return new S3SymbolStore({
    endpoint: dryRun ? "https://unused.invalid" : env("SYMBOLS_ENDPOINT"),
    bucket: dryRun ? "unused" : env("SYMBOLS_BUCKET"),
    region: Deno.env.get("SYMBOLS_REGION") ?? "auto",
    accessKeyId: dryRun ? "unused" : env("SYMBOLS_ACCESS_KEY_ID"),
    secretAccessKey: dryRun ? "unused" : env("SYMBOLS_SECRET_ACCESS_KEY"),
  });
}

function usage(): never {
  console.error(
    `usage:
  symbolicate upload-js --dir <dist> --bundle-id <id> [--keep] [--dry-run]
  symbolicate upload-ios --dsym <JetLag.app.dSYM.zip> --build <n> [--dry-run]
  symbolicate upload-android --mapping <mapping.txt> --build <n> [--native-symbols <zip>] [--dry-run]
  symbolicate resolve --report <report.json> (--fetch | --dsym <dSYM> [--dsym ...] | --mapping <mapping.txt>)`,
  );
  Deno.exit(2);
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
      dsym: { type: "string", multiple: true },
      mapping: { type: "string" },
      build: { type: "string" },
      "native-symbols": { type: "string" },
      report: { type: "string" },
      fetch: { type: "boolean" },
    },
  });
  const dryRun = values["dry-run"] === true;
  const command = positionals[0];
  if (command === "upload-ios") {
    const dsym = values.dsym?.[0];
    if (dsym === undefined || values.build === undefined) usage();
    const keys = await uploadIosSymbols({
      dsymZip: dsym,
      nativeBuild: values.build,
      store: storeFor(dryRun),
      dryRun,
    });
    for (const key of keys) {
      console.log(`${dryRun ? "would put" : "put"} ${key}`);
    }
    return;
  }
  if (command === "upload-android") {
    if (values.mapping === undefined || values.build === undefined) usage();
    const keys = await uploadAndroidSymbols({
      mapping: values.mapping,
      nativeBuild: values.build,
      store: storeFor(dryRun),
      dryRun,
      ...(values["native-symbols"] === undefined
        ? {}
        : { nativeSymbols: values["native-symbols"] }),
    });
    for (const key of keys) {
      console.log(`${dryRun ? "would put" : "put"} ${key}`);
    }
    return;
  }
  if (command === "resolve") {
    if (values.report === undefined) usage();
    const report = reportFromJson(
      JSON.parse(await Deno.readTextFile(values.report)),
    );
    let symbols: Symbols;
    if (values.fetch === true) {
      const dir = await Deno.makeTempDir({ prefix: "symbolicate-" });
      symbols = await fetchSymbols(report, storeFor(false), dir);
    } else {
      symbols = {
        ...(values.dsym === undefined ? {} : { dsyms: values.dsym }),
        ...(values.mapping === undefined
          ? {}
          : { mapping: await Deno.readTextFile(values.mapping) }),
      };
    }
    const frames = await symbolicateReport(report, symbols);
    frames.forEach((frame, i) => console.log(`${i}  ${formatFrame(frame)}`));
    return;
  }
  const dir = values.dir;
  const bundleId = values["bundle-id"];
  if (command !== "upload-js" || !dir || !bundleId) usage();
  const store = storeFor(dryRun);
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
