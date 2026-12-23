// Runs the workload on Deno and writes the report as JSON.
// Usage: deno run -A spikes/s7/src/deno.ts <out.json> [--polyfill]
import { runWorkload } from "./workload.ts";

const [out, flag] = Deno.args;
if (out === undefined) {
  throw new Error("usage: deno.ts <out.json> [--polyfill]");
}
const report = await runWorkload({ forcePolyfill: flag === "--polyfill" });
const withRuntime = {
  ...report,
  env: {
    ...report.env,
    runtime: `Deno ${Deno.version.deno} (V8 ${Deno.version.v8})`,
  },
};
await Deno.writeTextFile(out, JSON.stringify(withRuntime, null, 1));
console.log(`${withRuntime.env.runtime} temporal=${report.env.temporal}`);
console.log(`digest ${report.digest}`);
