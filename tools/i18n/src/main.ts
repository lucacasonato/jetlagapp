// CLI: `deno run --allow-read --allow-write tools/i18n/src/main.ts compile
// <catalog.json> <out.ts> --runtime=<module specifier>`

import { CatalogError, compileCatalog } from "./compile.ts";

const [command, input, output, ...flags] = Deno.args;
const runtime = flags.find((f) => f.startsWith("--runtime="))?.slice(10);

if (command !== "compile" || !input || !output || !runtime) {
  console.error(
    "usage: i18n compile <catalog.json> <out.ts> --runtime=<module specifier>",
  );
  Deno.exit(2);
}

try {
  const catalog = JSON.parse(await Deno.readTextFile(input));
  const source = compileCatalog(catalog, {
    runtimeModule: runtime,
    sourceName: input.split("/").pop() ?? input,
  });
  await Deno.writeTextFile(output, source);
} catch (error) {
  if (error instanceof CatalogError) {
    for (const problem of error.problems) {
      console.error(`${input}: ${problem.key}: ${problem.message}`);
    }
    Deno.exit(1);
  }
  throw error;
}
