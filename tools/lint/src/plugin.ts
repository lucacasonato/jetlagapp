// Custom lint rules for the JetLag repo, loaded by `deno lint` through the
// `lint.plugins` entry in the root `deno.json`. Every rule scopes itself by
// file path (see `scope.ts`), so the plugin is enabled once for the whole repo.
//
// `.svelte` files are linted by ESLint: see `tools/lint/eslint/plugin.ts`, which
// holds the Svelte versions of `no-literal-text`, `no-raw-style` and
// `no-view-imports`. Both plugins share `src/shared.ts`.

import noDate from "./rules/no-date.ts";
import noEpochNumbers from "./rules/no-epoch-numbers.ts";
import noGeoInLogs from "./rules/no-geo-in-logs.ts";
import noLiteralText from "./rules/no-literal-text.ts";
import noMathRandom from "./rules/no-math-random.ts";
import noRawStyle from "./rules/no-raw-style.ts";
import noViewImports from "./rules/no-view-imports.ts";

const plugin: Deno.lint.Plugin = {
  name: "jetlag",
  rules: {
    "no-date": noDate,
    "no-math-random": noMathRandom,
    "no-epoch-numbers": noEpochNumbers,
    "no-geo-in-logs": noGeoInLogs,
    "no-literal-text": noLiteralText,
    "no-raw-style": noRawStyle,
    "no-view-imports": noViewImports,
  },
};

export default plugin;
