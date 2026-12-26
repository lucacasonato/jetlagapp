import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";

const root = (path: string) =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));

// The map fixtures hold a `.json.gz` file whose hash is of the gzip bytes. The
// dev server would send it as `Content-Encoding: gzip`, and the browser would
// hand over the decoded text, so this sends it as plain bytes. The static build
// is served without the header already.
const rawGzip: Plugin = {
  name: "jetlag-raw-gzip",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url?.split("?")[0]?.endsWith(".json.gz") === true) {
        const writeHead = response.writeHead.bind(response);
        response.writeHead = ((status: number, ...rest: unknown[]) => {
          response.removeHeader("content-encoding");
          const headers = rest.find((r) => typeof r === "object" && r !== null);
          if (headers !== undefined) {
            delete (headers as Record<string, unknown>)["Content-Encoding"];
            delete (headers as Record<string, unknown>)["content-encoding"];
          }
          return (writeHead as (...a: unknown[]) => unknown)(status, ...rest);
        }) as typeof response.writeHead;
      }
      next();
    });
  },
};

// Used by Storybook and by `vite preview` over the static build.
export default defineConfig({
  plugins: [svelte(), rawGzip],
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
