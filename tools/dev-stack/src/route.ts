import { GPX_DIR } from "./config.ts";
import { adbPath, emulatorRunning, SERIAL } from "./android.ts";
import { bootedSimulator } from "./ios.ts";
import { capture } from "./proc.ts";

/** A location fix: position and time since the first fix. */
export type Fix = { lon: number; lat: number; offset: Temporal.Duration };

export interface RouteOptions {
  /** A fixture route name (`walking`, `train`, `end_game_approach`) or a GPX file. */
  route: string;
  ios: boolean;
  android: boolean;
  /** Playback speed relative to the recorded times. */
  speed: number;
}

/** Reads the first track of a GPX file (the format of `packages/fixtures/gpx`). */
export function parseGpxFixes(text: string): Fix[] {
  const points = [
    ...text.matchAll(
      /<trkpt\s+lat="([^"]+)"\s+lon="([^"]+)"\s*>\s*<time>([^<]+)<\/time>/g,
    ),
  ];
  const first = points[0];
  if (!first) throw new Error("GPX has no track points with a time");
  const start = Temporal.Instant.from(first[3]!);
  return points.map((p) => ({
    lat: Number(p[1]),
    lon: Number(p[2]),
    offset: start.until(Temporal.Instant.from(p[3]!), {
      largestUnit: "second",
    }),
  }));
}

/** Great-circle distance in metres. */
export function distanceMeters(a: Fix, b: Fix): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

/** Arguments of `xcrun simctl location <device> ...` that play the route. */
export function simctlStartArgs(fixes: Fix[], speed: number): string[] {
  let meters = 0;
  for (let i = 1; i < fixes.length; i++) {
    meters += distanceMeters(fixes[i - 1]!, fixes[i]!);
  }
  const seconds = fixes.at(-1)!.offset.total({ unit: "seconds" });
  const metersPerSecond = Math.max(0.1, (meters / seconds) * speed);
  return [
    "start",
    `--speed=${metersPerSecond.toFixed(2)}`,
    "--interval=1",
    ...fixes.map((f) => `${f.lat},${f.lon}`),
  ];
}

async function readRoute(route: string, gpxDir: string): Promise<Fix[]> {
  const path = route.endsWith(".gpx") ? route : `${gpxDir}/${route}.gpx`;
  try {
    return parseGpxFixes(await Deno.readTextFile(path));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(`no GPX file at ${path}`);
    }
    throw error;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `pnpm dev:route <route>`: plays a GPX route on the booted simulator and
 * emulator of the stack (05 §17.4). Runs until the route ends; Ctrl-C stops it.
 */
export async function route(options: RouteOptions): Promise<void> {
  const fixes = await readRoute(options.route, GPX_DIR);
  const udid = options.ios ? await bootedSimulator() : undefined;
  const emulator = options.android && await emulatorRunning();
  if (!udid && !emulator) {
    throw new Error(
      "No jetlag-dev simulator or emulator is running. Start one with `pnpm dev:stack --ios|--android|--all`.",
    );
  }
  const total = fixes.at(-1)!.offset.total({ unit: "seconds" }) / options.speed;
  console.log(
    `playing ${options.route}: ${fixes.length} fixes, ${Math.round(total)} s${
      udid ? ", ios" : ""
    }${emulator ? ", android" : ""}`,
  );

  if (udid) {
    await capture("xcrun", [
      "simctl",
      "location",
      udid,
      ...simctlStartArgs(fixes, options.speed),
    ]);
  }

  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  Deno.addSignalListener("SIGINT", stop);
  try {
    // The emulator has no route player, so the fixes go one by one on the
    // recorded timeline. The simulator interpolates by itself.
    let previous = 0;
    for (const fix of fixes) {
      if (stopped) break;
      const at = fix.offset.total({ unit: "seconds" });
      await sleep(((at - previous) * 1000) / options.speed);
      previous = at;
      if (emulator) {
        await capture(adbPath(), [
          "-s",
          SERIAL,
          "emu",
          "geo",
          "fix",
          String(fix.lon),
          String(fix.lat),
        ]);
      }
    }
  } finally {
    Deno.removeSignalListener("SIGINT", stop);
    if (stopped && udid) {
      await capture("xcrun", ["simctl", "location", udid, "clear"]);
    }
  }
  console.log(stopped ? "stopped" : "route finished");
}
