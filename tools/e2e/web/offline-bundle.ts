// Builds the offline page's script with Vite into one string, so the fixture
// server can serve it inline. Built once per run.
import { fileURLToPath } from "node:url";
import { build } from "vite";

let cached: Promise<string> | undefined;

export function offlineBundle(): Promise<string> {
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
          input: fileURLToPath(new URL("./offline-boot.ts", import.meta.url)),
          output: { format: "es", codeSplitting: false },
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

/** The page: a state readout and the bundle, as an inline module. */
export function offlineHtml(code: string): string {
  const safe = code.replaceAll("</script", "<\\/script");
  return `<!doctype html>
<html lang="en"><body>
<pre id="state"></pre>
<script type="module">${safe}</script>
</body></html>`;
}
