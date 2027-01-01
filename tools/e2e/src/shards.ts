// Splits the web specs over the CI shards by how long each file takes.
//
// Playwright's own `--shard` splits by test count (here: by file, since the
// suites don't run in parallel), and a skipped test counts like a slow one. The
// `-shots` specs skip themselves without `E2E_SHOTS_DIR` and are a third of the
// tests, so one shard got all the slow files. Instead, `shard-timings.json`
// holds the seconds each file takes, and files are dealt out slowest first to
// the lightest shard. `deno task e2e:timings` rewrites the file from a full run
// (`spec-timings.json`, written by src/timings-reporter.ts).
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = join(here, "..", "web");
export const TIMINGS_FILE = join(here, "..", "shard-timings.json");

export type Shard = { index: number; count: number };

/** `1/3` is the first of three shards. */
export function parseShard(value: string): Shard {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || index < 1 || index > count) {
    throw new Error(`shard must look like 1/3, got "${value}"`);
  }
  return { index, count };
}

/**
 * Takes `--shard=1/3` or `--shard 1/3` out of the Playwright arguments, so the
 * files of the shard can be chosen here and not by Playwright.
 */
export function takeShard(
  args: string[],
): { args: string[]; shard: Shard | undefined } {
  const rest: string[] = [];
  let shard: Shard | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--shard") {
      shard = parseShard(args[++i] ?? "");
    } else if (arg.startsWith("--shard=")) {
      shard = parseShard(arg.slice("--shard=".length));
    } else rest.push(arg);
  }
  return { args: rest, shard };
}

/** How many tests a spec file declares (`test(`, `test.only(`, `test.fixme(`). */
export function testCount(source: string): number {
  return source.match(/^\s*test(?:\.\w+)?\(/gm)?.length ?? 0;
}

/**
 * Longest file first onto the shard with the least time so far. A file that is
 * not in `timings` yet (a new spec) is weighed as its tests (`tests`, by file)
 * times the median seconds per test of the files that are, so a big new spec
 * is not dealt out as a small one until the timings are updated. Without its
 * test count it counts as the median file; a `-shots` spec skips itself and
 * counts as nothing.
 */
export function assignShards(
  files: string[],
  timings: Record<string, number>,
  count: number,
  tests: Record<string, number> = {},
): string[][] {
  const median = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const known = files.filter((f) => f in timings);
  const perFile = median(known.map((f) => timings[f]!)) ?? 1;
  const perTest = median(
    known.filter((f) => timings[f]! > 0 && (tests[f] ?? 0) > 0)
      .map((f) => timings[f]! / tests[f]!),
  );
  const weight = (f: string): number => {
    if (f in timings) return timings[f]!;
    if (f.endsWith("-shots.spec.ts")) return 0;
    const n = tests[f];
    return perTest !== undefined && n !== undefined && n > 0
      ? perTest * n
      : perFile;
  };
  const shards = Array.from({ length: count }, () => ({
    files: [] as string[],
    seconds: 0,
  }));
  const sorted = [...files].sort((a, b) =>
    weight(b) - weight(a) || (a < b ? -1 : 1)
  );
  for (const file of sorted) {
    const lightest = shards.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    lightest.files.push(file);
    lightest.seconds += weight(file);
  }
  return shards.map((s) => s.files.sort());
}

export function specFiles(dir = WEB_DIR): string[] {
  return readdirSync(dir).filter((f) => f.endsWith(".spec.ts")).sort();
}

export function readTimings(file = TIMINGS_FILE): Record<string, number> {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as {
    files: Record<string, number>;
  };
  return parsed.files;
}

/** The spec files that shard `shard` runs. */
export function shardFiles(shard: Shard): string[] {
  const files = specFiles();
  const tests = Object.fromEntries(
    files.map((f) => [f, testCount(readFileSync(join(WEB_DIR, f), "utf8"))]),
  );
  const shards = assignShards(files, readTimings(), shard.count, tests);
  return shards[shard.index - 1]!;
}
