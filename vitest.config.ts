import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // The synthetic map generator (pipelines/) imports the format by this
      // name through its Deno import map. Geo tests load that generator.
      "@jetlag/geo/format": fileURLToPath(
        new URL("./packages/geo/src/format/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    // Agent worktrees under .claude/ hold full copies of the repo.
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    include: [
      "packages/*/src/**/*.test.ts",
      "packages/*/test/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      // The ESLint rules for `.svelte`. The name keeps `deno test` from running them.
      "tools/lint/eslint/**/*.spec.ts",
    ],
    // Installs the Temporal polyfill when the runtime has none, or when
    // JETLAG_FORCE_TEMPORAL_POLYFILL=1 (05 §2.6.7).
    setupFiles: ["./packages/time/src/vitest-setup.ts"],
    benchmark: {
      include: ["packages/*/bench/**/*.bench.ts"],
    },
  },
});
