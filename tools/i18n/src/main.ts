// CLI. Run from the repository root with `deno task i18n <command>`.
//
//   check [--release] [--dir=D]... [--src=S]... [--keys=FILE]...
//       Lint, unused and missing keys. With --release, every reachable
//       message must be reviewed. Defaults: dirs messages/en (and
//       content/en when it exists), sources apps packages server.
//   review list [--dir=D] [--drafts]
//   review approve KEY... --reviewer=NAME [--dir=D]
//   review prune [--dir=D]
//   build --out=DIR --runtime=SPECIFIER [--dir=D] [--locales=en,en-XA,ar-XB]
//   compile CATALOG.json OUT.ts --runtime=SPECIFIER
//   native [--check] [--dir=D]
//       Generates the iOS String Catalogs, Android strings.xml and the
//       argument order file from `<dir>/native.json`. With --check, fails when
//       the committed files are out of date.

import { parseArgs } from "node:util";
import { ALL_CARDS, CATEGORIES, QUESTIONS } from "@jetlag/rules";
import { loadTemporal } from "@jetlag/time";
import { buildCatalogs } from "./build.ts";
import { loadCatalogDir, REVIEW_FILE, serializeReview } from "./catalog.ts";
import { formatDiagnostic, runChecks } from "./check.ts";
import { CatalogError, compileCatalog } from "./compile.ts";
import { expectedContentKeys } from "./content.ts";
import { generateNative, NativeError } from "./native.ts";
import { approve, prune, REASON_TEXT, statusOf } from "./review.ts";

const DEFAULT_SOURCES = ["apps", "packages", "server"];

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

async function defaultDirs(): Promise<string[]> {
  const dirs = ["messages/en"];
  if (await exists("content/en")) dirs.push("content/en");
  return dirs;
}

function fail(message: string): never {
  console.error(message);
  Deno.exit(2);
}

async function check(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      release: { type: "boolean", default: false },
      dir: { type: "string", multiple: true },
      src: { type: "string", multiple: true },
      keys: { type: "string", multiple: true },
    },
  });
  await loadTemporal();
  const result = await runChecks({
    dirs: values.dir ?? await defaultDirs(),
    contentKeys: expectedContentKeys({
      categories: CATEGORIES,
      questions: QUESTIONS,
      cards: ALL_CARDS,
    }),
    sources: values.src ?? DEFAULT_SOURCES,
    keyLists: values.keys,
    release: values.release,
  });
  for (const d of result.diagnostics) {
    const line = formatDiagnostic(d);
    if (d.severity === "error") console.error(line);
    else console.warn(line);
  }
  const { messages, reviewed, draft } = result.counts;
  const errors = result.diagnostics.filter((d) => d.severity === "error")
    .length;
  console.log(
    `${messages} messages: ${reviewed} reviewed, ${draft} draft. ` +
      `${errors} errors.` + (values.release ? " (release mode)" : ""),
  );
  if (!result.ok) Deno.exit(1);
}

async function review(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dir: { type: "string", default: "messages/en" },
      drafts: { type: "boolean", default: false },
      reviewer: { type: "string" },
    },
  });
  const [action, ...keys] = positionals;
  const catalog = await loadCatalogDir(values.dir!);
  const reviewPath = `${values.dir}/${REVIEW_FILE}`;
  switch (action) {
    case "list": {
      for (const entry of catalog.entries) {
        if (typeof entry.source !== "string") continue;
        const status = statusOf(entry.source, catalog.review[entry.key]);
        if (status.status === "reviewed") {
          if (!values.drafts) {
            console.log(
              `reviewed  ${entry.key}  (${status.entry.reviewer}, ${status.entry.at})`,
            );
          }
        } else {
          console.log(
            `draft     ${entry.key}  (${REASON_TEXT[status.reason]})\n` +
              `            ${entry.source}`,
          );
        }
      }
      return;
    }
    case "approve": {
      if (keys.length === 0 || !values.reviewer) {
        fail("usage: i18n review approve KEY... --reviewer=NAME");
      }
      await loadTemporal();
      const at = Temporal.Now.instant().toString();
      const next = approve(catalog, keys, values.reviewer, at);
      await Deno.writeTextFile(reviewPath, serializeReview(next));
      console.log(`approved ${keys.length} message(s) as ${values.reviewer}`);
      return;
    }
    case "prune": {
      const next = prune(catalog);
      const removed = Object.keys(catalog.review).length -
        Object.keys(next).length;
      await Deno.writeTextFile(reviewPath, serializeReview(next));
      console.log(`removed ${removed} review entries`);
      return;
    }
    default:
      fail("usage: i18n review list|approve|prune");
  }
}

async function build(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      out: { type: "string" },
      runtime: { type: "string" },
      dir: { type: "string", default: "messages/en" },
      locales: { type: "string" },
      "source-locale": { type: "string" },
    },
  });
  if (!values.out || !values.runtime) {
    fail("usage: i18n build --out=DIR --runtime=SPECIFIER");
  }
  const sourceLocale = values["source-locale"];
  const written = await buildCatalogs({
    dir: values.dir!,
    out: values.out,
    runtime: values.runtime,
    locales: values.locales?.split(","),
    ...(sourceLocale === undefined ? {} : { sourceLocale }),
  });
  console.log(`wrote ${written.length} files to ${values.out}`);
}

async function compile(args: string[]): Promise<void> {
  const [input, output, ...flags] = args;
  const runtime = flags.find((f) => f.startsWith("--runtime="))?.slice(10);
  if (!input || !output || !runtime) {
    fail(
      "usage: i18n compile <catalog.json> <out.ts> --runtime=<module specifier>",
    );
  }
  try {
    const catalog = JSON.parse(await Deno.readTextFile(input));
    const source = compileCatalog(catalog, {
      runtimeModule: runtime,
      sourceName: input.split("/").pop() ?? input,
    });
    await Deno.writeTextFile(output, source);
  } catch (error) {
    if (error instanceof CatalogError) {
      for (const problem of error.problems) {
        console.error(`${input}: ${problem.key}: ${problem.message}`);
      }
      Deno.exit(1);
    }
    throw error;
  }
}

/** Where the generated native files live, relative to the repository root. */
const NATIVE_OUTPUTS = {
  localizable: "apps/ios/App/App/Localizable.xcstrings",
  infoPlist: "apps/ios/App/App/InfoPlist.xcstrings",
  androidStrings: "apps/android/app/src/main/res/values/strings.xml",
  args: "apps/native/native-args.json",
} as const;

async function native(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      dir: { type: "string", default: "messages/en" },
      check: { type: "boolean", default: false },
    },
  });
  let files;
  try {
    files = generateNative(await loadCatalogDir(values.dir!));
  } catch (error) {
    if (!(error instanceof NativeError)) throw error;
    for (const problem of error.problems) console.error(problem);
    Deno.exit(1);
  }
  const stale: string[] = [];
  for (const [name, path] of Object.entries(NATIVE_OUTPUTS)) {
    const text = files[name as keyof typeof NATIVE_OUTPUTS];
    if (values.check) {
      let current: string | undefined;
      try {
        current = await Deno.readTextFile(path);
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      if (current !== text) stale.push(path);
    } else {
      await Deno.writeTextFile(path, text);
    }
  }
  if (stale.length > 0) {
    console.error(
      `out of date, run \`deno task i18n native\`:\n  ${stale.join("\n  ")}`,
    );
    Deno.exit(1);
  }
  console.log(
    values.check ? "native strings are up to date" : "wrote native strings",
  );
}

const [command, ...rest] = Deno.args;
switch (command) {
  case "check":
    await check(rest);
    break;
  case "review":
    await review(rest);
    break;
  case "build":
    await build(rest);
    break;
  case "compile":
    await compile(rest);
    break;
  case "native":
    await native(rest);
    break;
  default:
    fail(
      "usage: i18n check|review|build|compile|native (see the header of main.ts)",
    );
}
