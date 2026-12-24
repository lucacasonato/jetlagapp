// Entry point of `deno task admin`.
import { createTokenStore } from "./auth/store.ts";
import { systemExec, systemFiles } from "./auth/system.ts";
import { run } from "./cli.ts";

if (import.meta.main) {
  const home = Deno.env.get("HOME") ?? ".";
  const code = await run(Deno.args, {
    env: (name) => Deno.env.get(name),
    readFile: (path) => Deno.readFile(path),
    tokens: createTokenStore({
      exec: systemExec,
      os: Deno.build.os,
      filePath: `${home}/.config/jetlag-admin/credentials.json`,
      files: systemFiles,
    }),
    now: () => Temporal.Now.instant(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  Deno.exit(code);
}
