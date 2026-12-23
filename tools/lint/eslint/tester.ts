// A RuleTester that parses `.svelte` sources, for the rule specs. The specs run
// under Vitest. Fixtures are inline sources given a path, because the rules
// scope themselves by path (`packages/ui/…`).

import { RuleTester } from "eslint";
import svelteParser from "svelte-eslint-parser";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

export const UI_FILE = "packages/ui/src/Example.svelte";

export function svelteTester(): RuleTester {
  return new RuleTester({
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: [".svelte"],
      },
    },
  });
}

/** A component with a script and a template. */
export const component = (template: string, script = ""): string =>
  `<script lang="ts">\n${script}\n</script>\n\n${template}\n`;
