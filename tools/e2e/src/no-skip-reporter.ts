// Fails a CI run in which a test tagged `@no-skip` was skipped, so a guard
// that quietly turns a suite off (the sim clock moved, a missing tool) cannot
// hide a regression. Tests that sharding leaves out are not in the run at all.
import type { FullResult, Reporter, TestCase } from "@playwright/test/reporter";

export default class NoSkipReporter implements Reporter {
  readonly #skipped: string[] = [];

  onTestEnd(test: TestCase): void {
    if (test.tags.includes("@no-skip") && test.outcome() === "skipped") {
      this.#skipped.push(test.titlePath().slice(1).join(" > "));
    }
  }

  onEnd(): Promise<{ status: FullResult["status"] } | undefined> {
    if (this.#skipped.length === 0) return Promise.resolve(undefined);
    console.error(
      `\n${this.#skipped.length} test(s) tagged @no-skip were skipped, which fails the run in CI:\n${
        this.#skipped.map((title) => `  - ${title}`).join("\n")
      }`,
    );
    return Promise.resolve({ status: "failed" });
  }
}
