// ESLint flat config for `.svelte` files. The root `eslint.config.js` re-exports
// it, so `eslint .` from the repo root applies it.

import type { Linter } from "eslint";
import svelte from "eslint-plugin-svelte";
import svelteParser from "svelte-eslint-parser";
import tseslint from "typescript-eslint";
import plugin from "./plugin.ts";

const config: Linter.Config[] = [
  {
    ignores: [
      "**/node_modules/**",
      // Agent worktrees: full copies of the repo.
      ".claude/**",
      "**/dist/**",
      "**/storybook-static/**",
      "**/test-results/**",
      "**/playwright-report/**",
      // Compiled message catalogs and token output are generated.
      "apps/gallery/src/generated/**",
      "packages/tokens/dist/**",
      // Not ours.
      "plan/**",
      "rules/**",
    ],
  },
  ...(svelte.configs["flat/base"] as Linter.Config[]),
  {
    files: ["**/*.svelte"],
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        // Scripts are TypeScript. The parser is typescript-eslint's.
        parser: tseslint.parser,
        extraFileExtensions: [".svelte"],
      },
    },
    plugins: { jetlag: plugin },
    rules: {
      "jetlag/no-literal-text": "error",
      "jetlag/no-raw-style": "error",
      "jetlag/no-view-imports": "error",
    },
  },
];

export default config;
