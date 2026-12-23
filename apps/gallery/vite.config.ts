import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const root = (path: string) =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));

// Used by Storybook and by `vite preview` over the static build.
export default defineConfig({
  plugins: [svelte()],
  resolve: {
    // One Svelte runtime for the gallery and the workspace packages.
    dedupe: ["svelte"],
    alias: {
      // The synthetic map generator (pipelines/) imports the bundle format by
      // this name through its Deno import map. It is not a pnpm package, so
      // the bundler needs the same mapping (TEST-01a).
      "@jetlag/geo/format": root("packages/geo/src/format/index.ts"),
    },
  },
  // The stories read packages/, pipelines/ and the message catalogs outside
  // this app.
  server: { fs: { allow: [root(".")] } },
});
