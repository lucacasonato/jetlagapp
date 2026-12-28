import { maps } from "./maps.ts";
import { route } from "./route.ts";
import { setup } from "./setup.ts";
import { smoke } from "./smoke.ts";
import { stack } from "./stack.ts";

const USAGE = `usage: deno task dev:<command>

  dev:stack [--seed <name> | --no-seed] [--pipeline] [--no-media-worker]
            [--ios] [--android] [--all] [--headless] [--keep-devices]
                                          start the local stack (default seed: demo);
                                          --pipeline also builds and starts the map pipeline;
                                          --no-media-worker leaves uploads unprocessed
                                          (the worker needs ffmpeg and libvips);
                                          --ios, --android, --all also boot the jetlag-dev
                                          simulator and emulator, install the mkcert root,
                                          build and install the debug shells and open them;
                                          --headless shows no device window;
                                          --keep-devices leaves booted devices running on exit
  dev:route <walking|train|end_game_approach|file.gpx> [--ios] [--android] [--speed <x>]
                                          play a GPX route on the running devices (default:
                                          both, speed 1 = recorded times)
  dev:maps [--region <geofabrik path>] [--bbox minLon,minLat,maxLon,maxLat]
           [--tz <IANA zone>] [--basemap-build <yyyymmdd>]
           [--previous <mapVersionId>]
           [--feeds <id,id,...>] [--modes <mode,mode,...>] [--no-osm]
                                          run a map build through the running stack's api
                                          (default: Monaco; needs network). A feed id is
                                          a Transitous one like mc/horaires-reseau-urbain-compagnie-des-autobus-de-monaco,
                                          or mdb:<Mobility Database id>
  dev:setup [--skip-trust] [--skip-images]
                                          mkcert CA and certificate, pull images
  dev:smoke                               S3 upload smoke test against a running stack
`;

/** Parses the process arguments. Exported for tests. */
export function parseArgs(args: string[]): {
  command: "stack" | "setup" | "smoke" | "maps" | "route";
  seed: string | null;
  skipTrust: boolean;
  skipImages: boolean;
  pipeline: boolean;
  mediaWorker: boolean;
  maps: Record<string, string>;
  devices: {
    ios: boolean;
    android: boolean;
    headless: boolean;
    keepDevices: boolean;
  };
  route: { route: string; speed: number };
} {
  const [command, ...rest] = args;
  if (!["stack", "setup", "smoke", "maps", "route"].includes(command ?? "")) {
    throw new Error(USAGE);
  }
  let seed: string | null = "demo";
  let skipTrust = false;
  let skipImages = false;
  let pipeline = false;
  let mediaWorker = true;
  const mapsArgs: Record<string, string> = {};
  const devices = {
    ios: false,
    android: false,
    headless: false,
    keepDevices: false,
  };
  const routeArgs = { route: "", speed: 1 };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--no-seed") seed = null;
    else if (arg === "--seed" && rest[i + 1]) seed = rest[++i];
    else if (arg === "--skip-trust") skipTrust = true;
    else if (arg === "--skip-images") skipImages = true;
    else if (arg === "--pipeline") pipeline = true;
    else if (command === "stack" && arg === "--no-media-worker") {
      mediaWorker = false;
    } else if (command === "maps" && arg === "--no-osm") {
      mapsArgs["no-osm"] = "1";
    } else if (
      command === "maps" &&
      [
        "--region",
        "--bbox",
        "--tz",
        "--basemap-build",
        "--previous",
        "--feeds",
        "--modes",
      ].includes(arg) &&
      rest[i + 1]
    ) mapsArgs[arg.slice(2)] = rest[++i];
    else if (arg === "--ios") devices.ios = true;
    else if (arg === "--android") devices.android = true;
    else if (arg === "--all") devices.ios = devices.android = true;
    else if (arg === "--headless") devices.headless = true;
    else if (arg === "--keep-devices") devices.keepDevices = true;
    else if (command === "route" && arg === "--speed" && rest[i + 1]) {
      routeArgs.speed = Number(rest[++i]);
      if (!(routeArgs.speed > 0)) throw new Error("--speed must be above 0");
    } else if (
      command === "route" && !arg.startsWith("--") && !routeArgs.route
    ) {
      routeArgs.route = arg;
    } else throw new Error(`unknown argument ${arg}\n\n${USAGE}`);
  }
  if (command === "route") {
    if (!routeArgs.route) throw new Error(`missing route\n\n${USAGE}`);
    // Without --ios or --android, a route plays on every running device.
    if (!devices.ios && !devices.android) devices.ios = devices.android = true;
  }
  return {
    command: command as "stack",
    seed,
    skipTrust,
    skipImages,
    pipeline,
    mediaWorker,
    maps: mapsArgs,
    devices,
    route: routeArgs,
  };
}

async function main(): Promise<void> {
  try {
    const args = parseArgs(Deno.args);
    if (args.command === "setup") {
      await setup({ skipTrust: args.skipTrust, skipImages: args.skipImages });
    } else if (args.command === "smoke") await smoke();
    else if (args.command === "maps") await maps(args.maps);
    else if (args.command === "route") {
      await route({ ...args.route, ...args.devices });
    } else {
      await stack({
        seed: args.seed,
        pipeline: args.pipeline,
        mediaWorker: args.mediaWorker,
        devices: args.devices,
      });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
  Deno.exit(0);
}

if (import.meta.main) await main();
