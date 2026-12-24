// Vitest browser mode for the client's browser tests (CLI-04): the tests run
// in a real Chromium page, so the elimination module worker is the one the web
// app starts. `pnpm --filter @jetlag/client run test:browser`. Not part of the
// root `vitest run`, which has no browser.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const monaco = new URL("../fixtures/maps/monaco/", import.meta.url);

export default defineConfig({
  resolve: {
    alias: {
      // The same alias as the root config.
      "@jetlag/geo/format": fileURLToPath(
        new URL("../geo/src/format/index.ts", import.meta.url),
      ),
    },
  },
  server: {
    // The worker entry and the fixtures are in sibling packages.
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
  },
  test: {
    include: ["browser/**/*.browser.test.ts"],
    setupFiles: ["../time/src/vitest-setup.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
      commands: {
        /** A file of the Monaco fixture map, as base64. The page has no file system. */
        async readMonacoFile(_context, name: string): Promise<string> {
          if (!/^[0-9a-f]{64}\.[a-z.]+$/.test(name)) {
            throw new Error(`not a map file: ${name}`);
          }
          return (await readFile(new URL(name, monaco))).toString("base64");
        },
      },
    },
  },
});
