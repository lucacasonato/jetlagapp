// `deno task e2e:timings [spec-timings.json ...]`: rewrites
// `tools/e2e/shard-timings.json`, which balances the CI shards (src/shards.ts),
// from the `spec-timings.json` of full runs. Run one browser without `--shard`
// first: `pnpm e2e:web -- --project=webkit`. The files of the shards of one run
// can be passed together; a spec in several files gets the average.
import { TIMINGS_FILE } from "../shards.ts";

const DEFAULT = ".local/e2e-artifacts/web/spec-timings.json";

async function main(): Promise<void> {
  const paths = Deno.args.length > 0 ? Deno.args : [DEFAULT];
  const sums = new Map<string, { seconds: number; runs: number }>();
  for (const path of paths) {
    const run = JSON.parse(await Deno.readTextFile(path)) as {
      files: Record<string, number>;
    };
    for (const [file, seconds] of Object.entries(run.files)) {
      const sum = sums.get(file) ?? { seconds: 0, runs: 0 };
      sums.set(file, { seconds: sum.seconds + seconds, runs: sum.runs + 1 });
    }
  }
  const files = Object.fromEntries(
    [...sums]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([file, { seconds, runs }]) => [file, Math.round(seconds / runs)]),
  );
  await Deno.writeTextFile(
    TIMINGS_FILE,
    JSON.stringify(
      {
        "//":
          "Seconds each web spec file takes; deals the CI shards out (src/shards.ts). Rewrite with `deno task e2e:timings`.",
        files,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`wrote ${Object.keys(files).length} specs to ${TIMINGS_FILE}`);
}

if (import.meta.main) await main();
