// ESLint lints `.svelte` files only. `deno lint` does the rest, and cannot
// parse Svelte. The rules and their config are in `tools/lint/eslint/`.
export { default } from "./tools/lint/eslint/config.ts";
