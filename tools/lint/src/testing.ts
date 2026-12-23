import { assertEquals } from "@std/assert";
import plugin from "./plugin.ts";

/**
 * Runs the whole plugin on `source` as if it were the file `filename` and
 * returns the messages reported by `rule`, in source order.
 */
export function lint(rule: string, filename: string, source: string): string[] {
  const id = `${plugin.name}/${rule}`;
  return Deno.lint.runPlugin(plugin, filename, source)
    .filter((diagnostic) => diagnostic.id === id)
    .sort((a, b) => a.range[0] - b.range[0])
    .map((diagnostic) => diagnostic.message);
}

export interface Fixture {
  name: string;
  file: string;
  source: string;
  /** Number of diagnostics expected from the rule. 0 is a passing fixture. */
  count: number;
}

/** Registers one `Deno.test` per fixture. */
export function fixtureTests(rule: string, fixtures: Fixture[]): void {
  for (const fixture of fixtures) {
    Deno.test(`${rule}: ${fixture.name}`, () => {
      assertEquals(
        lint(rule, fixture.file, fixture.source).length,
        fixture.count,
        `${rule} on ${fixture.file}`,
      );
    });
  }
}
