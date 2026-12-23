// Entry point of `deno task admin`.
import { run } from "./unlock/cli.ts";

if (import.meta.main) {
  const code = await run(Deno.args, {
    env: (name) => Deno.env.get(name),
    readFile: (path) => Deno.readFile(path),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  Deno.exit(code);
}
