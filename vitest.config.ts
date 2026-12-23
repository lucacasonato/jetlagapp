import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    // Installs the Temporal polyfill when the runtime has none, or when
    // JETLAG_FORCE_TEMPORAL_POLYFILL=1 (05 §2.6.7).
    setupFiles: ["./packages/time/src/vitest-setup.ts"],
  },
});
