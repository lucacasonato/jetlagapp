// Writes how long each spec file took (`spec-timings.json` in the artifacts
// folder) and prints the slowest files and tests, so a slow shard can be read
// from its log. `deno task e2e:timings` turns the file of a full run into the
// committed `shard-timings.json` that balances the shards (src/shards.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import process from "node:process";
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";

export default class TimingsReporter implements Reporter {
  readonly #files = new Map<string, number>();
  readonly #tests: { title: string; ms: number }[] = [];
  #project = "";

  onTestEnd(test: TestCase, result: TestResult): void {
    this.#project = test.parent.project()?.name ?? this.#project;
    const file = test.location.file.replace(/^.*\/(web|mixed)\//, "");
    // A skipped file (the `-shots` specs, without E2E_SHOTS_DIR) counts as 0.
    this.#files.set(file, (this.#files.get(file) ?? 0) + result.duration);
    if (test.outcome() === "skipped") return;
    this.#tests.push({
      title: test.titlePath().slice(2).join(" > "),
      ms: result.duration,
    });
  }

  onEnd(_result: FullResult): void {
    const seconds = (ms: number) => Math.round(ms / 100) / 10;
    const files = [...this.#files].sort((a, b) => b[1] - a[1]);
    const dir = process.env["E2E_ARTIFACTS_DIR"] ?? ".local/e2e-artifacts";
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      `${dir}/spec-timings.json`,
      JSON.stringify(
        {
          project: this.#project,
          files: Object.fromEntries(files.map(([f, ms]) => [f, seconds(ms)])),
        },
        null,
        2,
      ) + "\n",
    );
    const total = files.reduce((sum, [, ms]) => sum + ms, 0);
    console.log(
      `\nspec timings (${this.#project}, ${seconds(total)} s of test time):`,
    );
    for (const [file, ms] of files) {
      console.log(`  ${String(seconds(ms)).padStart(7)} s  ${file}`);
    }
    console.log("slowest tests:");
    for (const t of this.#tests.sort((a, b) => b.ms - a.ms).slice(0, 12)) {
      console.log(`  ${String(seconds(t.ms)).padStart(7)} s  ${t.title}`);
    }
  }
}
