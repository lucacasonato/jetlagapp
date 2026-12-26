// Builds `packs-boot.ts` with Vite into one script that the spec runs in the
// app's page. Built once per run.
import { fileURLToPath } from "node:url";
import { build } from "vite";

let cached: Promise<string> | undefined;

export function packsBundle(): Promise<string> {
  cached ??= (async () => {
    const result = await build({
      configFile: false,
      logLevel: "silent",
      root: fileURLToPath(new URL(".", import.meta.url)),
      build: {
        write: false,
        minify: false,
        target: "es2022",
        rollupOptions: {
          input: fileURLToPath(new URL("./packs-boot.ts", import.meta.url)),
          output: { format: "iife", codeSplitting: false },
        },
      },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((o) =>
      "output" in o ? o.output.filter((c) => c.type === "chunk") : []
    );
    if (chunks.length !== 1) {
      throw new Error(`expected one chunk, got ${chunks.length}`);
    }
    return chunks[0]!.code;
  })();
  return cached;
}
