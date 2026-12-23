// Custom lint rules for the JetLag repo, loaded by `deno lint` through the
// `lint.plugins` entry in the root `deno.json`. Every rule scopes itself by
// file path (see `scope.ts`), so the plugin is enabled once for the whole repo.
//
// TODO(DS-03): `jetlag/no-literal-text` and `jetlag/no-raw-style` only see
// `.ts`/`.tsx`, because `deno lint` can't parse `.svelte`. When the first
// `.svelte` component lands (DS-03), port both rules to `eslint-plugin-svelte`
// custom rules (the `jetlag/no-raw-text` rule in 05 §15.6), share the
// word lists and regexes from `rules/`, wire ESLint into `pnpm check:lint`,
// and add the same failing/passing fixtures as `.svelte` cases.

import noDate from "./rules/no-date.ts";
import noEpochNumbers from "./rules/no-epoch-numbers.ts";
import noGeoInLogs from "./rules/no-geo-in-logs.ts";
import noLiteralText from "./rules/no-literal-text.ts";
import noMathRandom from "./rules/no-math-random.ts";
import noRawStyle from "./rules/no-raw-style.ts";

const plugin: Deno.lint.Plugin = {
  name: "jetlag",
  rules: {
    "no-date": noDate,
    "no-math-random": noMathRandom,
    "no-epoch-numbers": noEpochNumbers,
    "no-geo-in-logs": noGeoInLogs,
    "no-literal-text": noLiteralText,
    "no-raw-style": noRawStyle,
  },
};

export default plugin;
