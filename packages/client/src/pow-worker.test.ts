// The proof-of-work worker runs in its own context. The page installs the
// Temporal polyfill on its main thread only, and WebKit has no native
// Temporal, so a worker that pulls in a module that uses Temporal fails there
// with "Can't find variable: Temporal" (SEC-02). The worker must reach nothing
// but the pure solver.
import { build } from "vite";
import { expect, test } from "vitest";

const entry = new URL("./pow-worker.ts", import.meta.url).pathname;

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"], fileName: "worker" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const chunks = outputs.flatMap((o) => "output" in o ? o.output : []);
  return chunks.map((c) => "code" in c ? c.code : "").join("\n");
}

test("the worker bundle reaches no Temporal and no other package code", async () => {
  const code = await bundle();
  expect(code).toContain("solvePow");
  expect(code).not.toMatch(/Temporal/);
  // The barrel of @jetlag/api pulls in zod schemas and the time package.
  expect(code).not.toMatch(/zod|@jetlag\/time/i);
});
