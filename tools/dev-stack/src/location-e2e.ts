// Route E2E of Android location sharing (NAT-04b, 05 §8.1) on an emulator.
//
// It plays a GPX route into the emulator and checks, through the stand-in of
// `location-check-server.ts` and `dumpsys`, that the foreground service, its
// notification, the server-driven profiles, the local queue and the upload hold
// up: in the foreground, in the background, with the screen off, while the
// server fails, across a kill of the process, at a pause, a refusal, "Stop for
// now" and the end of the run.
//
// Needs a debug shell built for the stand-in, installed on the emulator:
//
//   JETLAG_LOCATION_CHECK=https://localhost:8465 \
//     apps/native/scripts/build-android.sh assembleDebug -PjetlagApiHostDebug=localhost:8465
//   adb -s emulator-5660 install -r -t apps/android/app/build/outputs/apk/debug/app-debug.apk
//
//   deno run --allow-run --allow-net --allow-read --allow-env \
//     tools/dev-stack/src/location-e2e.ts [--serial emulator-5660] [--port 8465] [--route walking]
//
// The emulator must trust the mkcert root (`pnpm dev:stack --android` puts it
// into the user CA store). This script does not touch other devices.
import { GPX_DIR } from "./config.ts";
import { adbPath } from "./android.ts";
import { capture, waitFor } from "./proc.ts";
import { distanceMeters, parseGpxFixes } from "./route.ts";
import type { Fix } from "./route.ts";
import { serve } from "./location-check-server.ts";
import type { CheckServer } from "./location-check-server.ts";

const APP = "dev.lcas.jetlagapp";

function flag(name: string, fallback: string): string {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? Deno.args[i + 1]! : fallback;
}

const serial = flag("serial", "emulator-5660");
const port = Number(flag("port", "8465"));
const routeName = flag("route", "walking");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (n: number) => Temporal.Duration.from({ seconds: n });

function adb(...args: string[]): Promise<string> {
  return capture(adbPath(), ["-s", serial, ...args]);
}
const shell = (command: string) => adb("shell", command);

const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  results.push({ name, ok, detail });
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`,
  );
}

/** Plays the route into the emulator, back and forth, one position every two seconds. */
class Player {
  #running = false;
  #done: Promise<void> = Promise.resolve();
  readonly path: Fix[];

  constructor(route: Fix[]) {
    // Every second position: about 27 m apart, past the 15 m filter.
    const forth = route.filter((_, i) => i % 2 === 0);
    this.path = [...forth, ...forth.slice(0, -1).reverse()];
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#done = (async () => {
      for (let i = 0; this.#running; i = (i + 1) % this.path.length) {
        const fix = this.path[i]!;
        await adb("emu", "geo", "fix", String(fix.lon), String(fix.lat))
          .catch(() => {});
        await sleep(2000);
      }
    })();
  }

  async stop() {
    this.#running = false;
    await this.#done;
  }

  /** Metres from `lat, lng` to the nearest point of the route. */
  distanceToRoute(lat: number, lng: number): number {
    const at = { lat, lon: lng, offset: Temporal.Duration.from("PT0S") };
    return Math.min(...this.path.map((p) => distanceMeters(p, at)));
  }
}

type Received = CheckServer["fixes"][number];

const fixesAfter = (server: CheckServer, n: number): Received[] =>
  server.fixes.slice(n);

async function waitForFixes(
  server: CheckServer,
  from: number,
  count: number,
  what: string,
  timeout = 60,
): Promise<Received[]> {
  await waitFor(what, () => {
    if (server.fixes.length - from < count) {
      return Promise.reject(
        new Error(`${server.fixes.length - from}/${count}`),
      );
    }
    return Promise.resolve();
  }, { timeout: seconds(timeout) });
  return fixesAfter(server, from);
}

async function serviceState(): Promise<
  { running: boolean; foreground: boolean; types: string }
> {
  const dump = await shell(`dumpsys activity services ${APP}`);
  const i = dump.indexOf(
    "ServiceRecord",
    dump.indexOf("LocationSessionService") - 100,
  );
  if (dump.indexOf("LocationSessionService") < 0) {
    return { running: false, foreground: false, types: "" };
  }
  // The record runs up to the next `* ServiceRecord`.
  const next = dump.indexOf("* ServiceRecord", i);
  const part = dump.slice(i, next < 0 ? undefined : next);
  return {
    running: true,
    foreground: /isForeground=true/.test(part),
    types: /types=(0x[0-9a-f]+)/.exec(part)?.[1] ?? "",
  };
}

async function notificationDump(): Promise<string> {
  const dump = await shell("dumpsys notification --noredact");
  return dump.split("NotificationRecord").filter((r) =>
    r.includes(`pkg=${APP}`) && r.includes("id=4101")
  ).join("\n");
}

async function waitForService(up: boolean, what: string, timeout = 30) {
  await waitFor(what, async () => {
    const s = await serviceState();
    if ((s.running && s.foreground) !== up) throw new Error(JSON.stringify(s));
  }, { timeout: seconds(timeout), interval: seconds(1) });
}

async function waitForLog(server: CheckServer, text: string, timeout = 30) {
  const from = server.log.length;
  await waitFor(`page log "${text}"`, () => {
    if (!server.log.slice(from).some((l) => l.includes(text))) {
      return Promise.reject(new Error("not yet"));
    }
    return Promise.resolve();
  }, { timeout: seconds(timeout) });
}

/** Queues a command for the page and waits until the page has run it. */
async function command(
  server: CheckServer,
  body: { kind: "start" | "update" | "stop"; profile?: string; until?: string },
) {
  const from = server.log.length;
  server.commands.push({ ...body, id: server.commands.length + 1 });
  await waitFor(`command ${body.kind}`, () => {
    const done = server.log.slice(from).find((l) =>
      l.includes(`location command ${body.kind}`)
    );
    if (!done) return Promise.reject(new Error("not yet"));
    if (!done.includes("ok")) throw new Error(done);
    return Promise.resolve();
  }, { timeout: seconds(30) });
}

async function foreground() {
  await shell(`am start -n ${APP}/.MainActivity`);
  await sleep(1500);
}

const strictlyIncreasing = (fixes: Received[]) =>
  fixes.every((f, i) => i === 0 || f.at > fixes[i - 1]!.at);

const route = parseGpxFixes(
  await Deno.readTextFile(`${GPX_DIR}/${routeName}.gpx`),
);
const player = new Player(route);
const server = await serve(port);
let failed = false;

try {
  await adb("reverse", `tcp:${port}`, `tcp:${port}`);
  await shell(`pm clear ${APP}`);
  await shell(`pm grant ${APP} android.permission.ACCESS_FINE_LOCATION`);
  await shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
  await adb(
    "emu",
    "geo",
    "fix",
    String(route[0]!.lon),
    String(route[0]!.lat),
  );
  await shell("input keyevent KEYCODE_WAKEUP");
  await shell(`am start -n ${APP}/.MainActivity`);

  // -- start ---------------------------------------------------------------
  await waitForLog(server, "location session started", 60);
  player.start();
  await waitForService(true, "the location service in the foreground");
  const state = await serviceState();
  check(
    "foreground service of type location",
    state.foreground && state.types === "0x00000008",
    state.types,
  );
  const note = await notificationDump();
  check(
    "ongoing notification with Open and Stop for now",
    note.includes("ONGOING_EVENT") && note.includes("channel=tracker") &&
      note.includes("Sharing location") && note.includes('"Open"') &&
      note.includes('"Stop for now"'),
  );
  const packageInfo = await shell(`dumpsys package ${APP}`);
  check(
    "no background location permission",
    !packageInfo.includes("ACCESS_BACKGROUND_LOCATION") &&
      packageInfo.includes("android.permission.ACCESS_FINE_LOCATION"),
  );

  // -- in the foreground ----------------------------------------------------
  const inForeground = await waitForFixes(
    server,
    0,
    4,
    "fixes in the foreground",
  );
  check(
    "foreground fixes arrive in order, from the route, with the session token",
    strictlyIncreasing(inForeground) &&
      inForeground.every((f) => f.src === "fg") &&
      inForeground.every((f) => player.distanceToRoute(f.lat, f.lng) < 60) &&
      server.tokens.size === 1 && server.tokens.has("location-token"),
    `${inForeground.length} fixes`,
  );

  // -- in the background -----------------------------------------------------
  await shell("input keyevent KEYCODE_HOME");
  await sleep(1500);
  let mark = server.fixes.length;
  const inBackground = await waitForFixes(
    server,
    mark,
    4,
    "fixes in the background",
  );
  check(
    "fixes keep arriving in the background, tagged bg",
    inBackground.slice(1).every((f) => f.src === "bg") &&
      strictlyIncreasing(inBackground),
    `${inBackground.length} fixes`,
  );

  // -- screen off ---------------------------------------------------------------
  await shell("input keyevent KEYCODE_SLEEP");
  mark = server.fixes.length;
  const screenOff = await waitForFixes(
    server,
    mark,
    3,
    "fixes with the screen off",
  );
  check("fixes keep arriving with the screen off", screenOff.length >= 3);
  await shell("input keyevent KEYCODE_WAKEUP");

  // -- the server fails, the queue keeps the fixes ----------------------------------
  server.mode.status = 503;
  mark = server.fixes.length;
  const outageStart = Date.now();
  await sleep(25_000);
  check(
    "nothing is accepted while the server answers 503",
    server.fixes.length === mark,
  );
  server.mode.status = 200;
  const afterOutage = await waitForFixes(
    server,
    mark,
    6,
    "the backlog after the outage",
    90,
  );
  const backlog = afterOutage.filter((f) =>
    f.receivedAtMs > outageStart + 24_000
  );
  check(
    "the backlog arrives after the outage, in order, without repeats",
    backlog.length >= 6 && strictlyIncreasing(server.fixes),
    `${backlog.length} fixes`,
  );

  // -- a kill of the process ---------------------------------------------------------
  server.mode.status = 503;
  mark = server.fixes.length;
  await sleep(18_000);
  const pidBefore = (await shell(`pidof ${APP}`)).trim().split(/\s+/)[0]!;
  const queuedBeforeKill = await shell(
    `run-as ${APP} sqlite3 databases/jetlag-location.db "select count(*) from fixes" 2>&1 || true`,
  );
  await shell(`run-as ${APP} kill -9 ${pidBefore}`);
  const killedAt = Temporal.Now.instant();
  server.mode.status = 200;
  await sleep(1000);
  const killedFixes = server.fixes.length;
  const lateFixes = await waitForFixes(
    server,
    mark,
    3,
    "the fixes taken before the kill",
    120,
  );
  check(
    "fixes queued before the kill reach the server after it",
    lateFixes.filter((f) =>
          Temporal.Instant.compare(Temporal.Instant.from(f.at), killedAt) < 0
        ).length >= 2 && strictlyIncreasing(server.fixes),
    `queue before kill: ${queuedBeforeKill.trim().slice(0, 40)}`,
  );
  // What the system does with a sticky service that has no screen: a finding for the device soak.
  await sleep(15_000);
  const pidAfter = (await shell(`pidof ${APP} || true`)).trim();
  const afterKill = await serviceState();
  const resumed = server.fixes.slice(killedFixes).some((f) =>
    Temporal.Instant.compare(Temporal.Instant.from(f.at), killedAt) > 0
  );
  console.log(
    `INFO  after the kill: process ${
      pidAfter ? "restarted" : "not restarted"
    }, ` +
      `service ${afterKill.running ? "running" : "not running"}` +
      `${afterKill.foreground ? " in the foreground" : ""}, ` +
      `${
        resumed ? "sampling resumed" : "no new fixes"
      } without the app on screen`,
  );

  // -- the app comes back and starts the session again ---------------------------------
  await foreground();
  await waitForLog(server, "location session started", 60);
  mark = server.fixes.length;
  const afterReturn = await waitForFixes(
    server,
    mark,
    3,
    "fixes after the app returned",
  );
  check(
    "reopening the app starts the session again",
    afterReturn.length >= 3 && strictlyIncreasing(server.fixes),
  );

  // -- profiles: a pause stops the service ------------------------------------------------
  await command(server, { kind: "update", profile: "paused" });
  await waitForService(false, "the service to stop at a pause");
  const paused = (await notificationDump()).length === 0;
  await sleep(10_000);
  mark = server.fixes.length;
  await sleep(10_000);
  check(
    "a paused profile ends the service, its notification and the fixes",
    paused && server.fixes.length === mark,
  );
  // The end-game profile asks the provider for balanced accuracy. The emulator
  // has no network location, so it delivers nothing under that priority: only
  // the service is checked here. The profile's settings are unit tested.
  await command(server, { kind: "start", profile: "endgame-hider" });
  await waitForService(true, "the service at the end-game profile");
  await command(server, { kind: "update", profile: "active" });
  mark = server.fixes.length;
  const switched = await waitForFixes(
    server,
    mark,
    2,
    "fixes after the switch to the active profile",
  );
  check(
    "starting after a pause and switching profiles keeps the service sampling",
    switched.length >= 2 && strictlyIncreasing(server.fixes),
  );

  // -- the server says nobody should share now -----------------------------------------------
  server.mode.sharing = false;
  await waitForService(
    false,
    "the service to stop when the server says sharing is off",
    90,
  );
  server.mode.sharing = true;
  check(
    "sharing:false from the server ends the session",
    server.log.some((l) => l.includes('"reason":"server"')),
  );
  await foreground();
  await command(server, { kind: "start", profile: "active" });
  await waitForService(true, "the service after sharing was off");

  // -- the server refuses the sender --------------------------------------------------------------
  server.mode.status = 403;
  await waitForService(false, "the service to stop at a refusal", 90);
  server.mode.status = 200;
  check(
    "a 403 ends the session with reason rejected",
    server.log.some((l) => l.includes('"reason":"rejected"')),
  );
  await foreground();
  await command(server, { kind: "start", profile: "active" });
  await waitForService(true, "the service after the refusal");

  // -- Stop for now ----------------------------------------------------------------------------------
  await shell("cmd statusbar expand-notifications");
  await sleep(1500);
  await shell("uiautomator dump /sdcard/nat04b-ui.xml");
  const ui = await shell("cat /sdcard/nat04b-ui.xml");
  const stop = /text="Stop for now"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/
    .exec(ui);
  if (stop) {
    const x = Math.round((Number(stop[1]) + Number(stop[3])) / 2);
    const y = Math.round((Number(stop[2]) + Number(stop[4])) / 2);
    await shell(`input tap ${x} ${y}`);
    await waitForService(false, "the service to stop from the notification");
  }
  await shell("cmd statusbar collapse");
  check(
    "Stop for now ends the session with reason user",
    !!stop && server.log.some((l) => l.includes('"reason":"user"')),
  );

  // -- the end of the run -------------------------------------------------------------------------------
  await foreground();
  await command(server, { kind: "start", profile: "active" });
  await waitForService(true, "the service before the end of the run");
  await command(server, {
    kind: "update",
    until: Temporal.Now.instant().add({ seconds: 12 }).toString(),
  });
  await waitForService(false, "the service to stop at the end of the run", 60);
  check(
    "the end of the run ends the session with reason until",
    server.log.some((l) => l.includes('"reason":"until"')),
  );
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  await player.stop();
  await shell(`am force-stop ${APP}`).catch(() => {});
  await server.stop();
}

const bad = results.filter((r) => !r.ok);
console.log(
  `\n${results.length - bad.length}/${results.length} checks passed${
    failed ? ", the run stopped early" : ""
  }`,
);
Deno.exit(failed || bad.length > 0 ? 1 : 0);
