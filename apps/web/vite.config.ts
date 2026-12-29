import { existsSync, readFileSync } from "node:fs";
import { Agent as HttpsAgent } from "node:https";
import process from "node:process";
import { fileURLToPath } from "node:url";
import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig, type ProxyOptions } from "vite";
import { allowsTestTools, appEnvOf } from "./src/build/app-env.ts";
import { contentSecurityPolicy } from "./src/build/csp.ts";

const root = (path: string) =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));

// `pnpm dev:stack` publishes the api on 8443. The e2e stacks move every port by
// `JETLAG_PORT_OFFSET` (05 §17.3), and so does this server.
const offset = Number(process.env["JETLAG_PORT_OFFSET"] ?? 0);
const apiTarget = process.env["JETLAG_API_URL"] ??
  `https://localhost:${8443 + offset}`;

// The stack's mkcert certificate, when `pnpm dev:setup` made one. The origins
// the api accepts for the refresh cookie are https (`server/src/config.ts`).
const tls = {
  cert: root(".local/tls/cert.pem"),
  key: root(".local/tls/key.pem"),
  ca: root(".local/tls/rootCA.pem"),
};
const https = existsSync(tls.cert) && existsSync(tls.key)
  ? { cert: readFileSync(tls.cert), key: readFileSync(tls.key) }
  : undefined;

// The page and the api share an origin in development: the api has no CORS for
// browsers yet, and the refresh cookie is SameSite=Strict. A deployed build
// calls the api origin from `config.json` instead. `pnpm preview` does the
// same for the built files (`scripts/serve.ts`).
const agent = existsSync(tls.ca)
  ? new HttpsAgent({ ca: readFileSync(tls.ca) })
  : undefined;
const forward: ProxyOptions = {
  target: apiTarget,
  ...(agent === undefined ? {} : { agent }),
};
const proxy: Record<string, ProxyOptions> = {
  "/v1": { ...forward, ws: true },
  "/healthz": forward,
  "/readyz": forward,
  "/internal/dev": forward,
};

export default defineConfig(({ command }) => ({
  plugins: [
    sveltekit({
      // A single-page app (05 §1.8): one fallback page serves every route.
      adapter: adapter({ fallback: "index.html", strict: true }),
      // the page registers `src/service-worker.ts` itself, at a time it chooses
      // and without an inline script (`controllers/service-worker.ts`).
      serviceWorker: { register: false },
      // Not in `vite dev`: HMR injects styles and scripts the policy refuses.
      ...(command === "build"
        ? {
          csp: {
            mode: "hash" as const,
            directives: contentSecurityPolicy(process.env),
          },
        }
        : {}),
    }),
  ],
  define: {
    // Test-only tools (the simulated location) are in the dev server, and in
    // a build that says it is local or staging (`JETLAG_APP_ENV`). Every other
    // build replaces this with "0", so the code behind it is dropped.
    "import.meta.env.JETLAG_SIMULATED_LOCATION": JSON.stringify(
      command === "serve" ||
        allowsTestTools(appEnvOf(process.env["JETLAG_APP_ENV"]))
        ? "1"
        : "0",
    ),
  },
  resolve: {
    // One Svelte runtime for the app and the workspace packages.
    dedupe: ["svelte"],
  },
  build: {
    target: "es2022",
    // Maps are uploaded to the private symbols bucket and never deployed
    // (05 §9.4): `hidden` writes them without a `sourceMappingURL`.
    sourcemap: "hidden",
    // Fonts stay files: the policy does not allow `data:` fonts.
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173 + offset,
    strictPort: true,
    ...(https === undefined ? {} : { https }),
    proxy,
    fs: { allow: [root(".")] },
  },
}));
