import { setup } from "./setup.ts";
import { smoke } from "./smoke.ts";
import { stack } from "./stack.ts";

const USAGE = `usage: deno task dev:<command>

  dev:stack [--seed <name> | --no-seed]   start the local stack (default seed: demo)
  dev:setup [--skip-trust]                mkcert CA and certificate, pull images
  dev:smoke                               S3 upload smoke test against a running stack
`;

/** Parses the process arguments. Exported for tests. */
export function parseArgs(args: string[]): {
  command: "stack" | "setup" | "smoke";
  seed: string | null;
  skipTrust: boolean;
} {
  const [command, ...rest] = args;
  if (command !== "stack" && command !== "setup" && command !== "smoke") {
    throw new Error(USAGE);
  }
  let seed: string | null = "demo";
  let skipTrust = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--no-seed") seed = null;
    else if (arg === "--seed" && rest[i + 1]) seed = rest[++i];
    else if (arg === "--skip-trust") skipTrust = true;
    else if (["--ios", "--android", "--all"].includes(arg)) {
      // TODO(PLAT-04): simulators and emulators.
      throw new Error(`${arg} isn't available yet (PLAT-04)`);
    } else throw new Error(`unknown argument ${arg}\n\n${USAGE}`);
  }
  return { command, seed, skipTrust };
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(Deno.args);
    if (args.command === "setup") await setup({ skipTrust: args.skipTrust });
    else if (args.command === "smoke") await smoke();
    else await stack({ seed: args.seed });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
  Deno.exit(0);
}

if (import.meta.main) await main();
