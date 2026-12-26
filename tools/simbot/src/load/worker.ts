// A shard of a load run in its own process (see `run.ts`).
import { workerMain } from "./run.ts";

if (import.meta.main) {
  try {
    await workerMain();
    // Sessions keep timers that would keep the process alive.
    Deno.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
}
