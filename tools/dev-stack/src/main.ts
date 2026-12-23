import { maps } from "./maps.ts";
import { setup } from "./setup.ts";
import { smoke } from "./smoke.ts";
import { stack } from "./stack.ts";

const USAGE = `usage: deno task dev:<command>

  dev:stack [--seed <name> | --no-seed] [--pipeline]
                                          start the local stack (default seed: demo);
                                          --pipeline also builds and starts the map pipeline
  dev:maps [--region <geofabrik path>] [--bbox minLon,minLat,maxLon,maxLat]
           [--tz <IANA zone>] [--basemap-build <yyyymmdd>]
           [--previous <mapVersionId>]
                                          run a map build through the running stack's api
                                          (default: Monaco; needs network)
  dev:setup [--skip-trust]                mkcert CA and certificate, pull images
  dev:smoke                               S3 upload smoke test against a running stack
`;

/** Parses the process arguments. Exported for tests. */
export function parseArgs(args: string[]): {
  command: "stack" | "setup" | "smoke" | "maps";
  seed: string | null;
  skipTrust: boolean;
  pipeline: boolean;
  maps: Record<string, string>;
} {
  const [command, ...rest] = args;
  if (!["stack", "setup", "smoke", "maps"].includes(command ?? "")) {
    throw new Error(USAGE);
  }
  let seed: string | null = "demo";
  let skipTrust = false;
  let pipeline = false;
  const mapsArgs: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--no-seed") seed = null;
    else if (arg === "--seed" && rest[i + 1]) seed = rest[++i];
    else if (arg === "--skip-trust") skipTrust = true;
    else if (arg === "--pipeline") pipeline = true;
    else if (
      command === "maps" &&
      ["--region", "--bbox", "--tz", "--basemap-build", "--previous"].includes(
        arg,
      ) &&
      rest[i + 1]
    ) mapsArgs[arg.slice(2)] = rest[++i];
    else if (["--ios", "--android", "--all"].includes(arg)) {
      // TODO(PLAT-04): simulators and emulators.
      throw new Error(`${arg} isn't available yet (PLAT-04)`);
    } else throw new Error(`unknown argument ${arg}\n\n${USAGE}`);
  }
  return {
    command: command as "stack",
    seed,
    skipTrust,
    pipeline,
    maps: mapsArgs,
  };
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(Deno.args);
    if (args.command === "setup") await setup({ skipTrust: args.skipTrust });
    else if (args.command === "smoke") await smoke();
    else if (args.command === "maps") await maps(args.maps);
    else await stack({ seed: args.seed, pipeline: args.pipeline });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
  Deno.exit(0);
}

if (import.meta.main) await main();
