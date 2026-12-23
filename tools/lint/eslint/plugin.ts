// The Svelte side of the JetLag lint rules. `deno lint` can't parse `.svelte`,
// so ESLint (with `svelte-eslint-parser`) runs these. They are the same rules
// as the `deno lint` plugin in `../src/plugin.ts`, scoped by the same paths and
// sharing its word lists and patterns (`../src/shared.ts`).
//
// Run with `pnpm check:lint` (ESLint, through the root `eslint.config.js`).

import type { ESLint } from "eslint";
import noLiteralText from "./rules/no-literal-text.ts";
import noRawStyle from "./rules/no-raw-style.ts";
import noViewImports from "./rules/no-view-imports.ts";

const plugin: ESLint.Plugin = {
  meta: { name: "jetlag" },
  rules: {
    "no-literal-text": noLiteralText,
    "no-raw-style": noRawStyle,
    "no-view-imports": noViewImports,
  },
};

export default plugin;
