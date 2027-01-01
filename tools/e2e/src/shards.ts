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

/**
 * Longest file first onto the shard with the least time so far. A file that is
 * not in `timings` yet (a new spec) counts as the median one, so it still
 * lands on a shard until the timings are updated.
 */
export function assignShards(
  files: string[],
  timings: Record<string, number>,
  count: number,
): string[][] {
  const known = files.flatMap((f) => (f in timings ? [timings[f]!] : []))
    .sort((a, b) => a - b);
  const fallback = known[Math.floor(known.length / 2)] ?? 1;
  const weight = (f: string) => timings[f] ?? fallback;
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
  const shards = assignShards(specFiles(), readTimings(), shard.count);
  return shards[shard.index - 1]!;
}
