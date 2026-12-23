// Drivers for the iOS simulator and the Android emulator of the local stack
// (05 §11.4, §17.6). `pnpm dev:stack --ios|--android` boots them and installs
// the debug shell; these relaunch it, read what it shows, record the screen
// and run Maestro flows.
//
// What the shell shows is read through the api's probe route
// (`/internal/dev/probe`): the iOS web view console can't be read from tools,
// and this works the same on Android. Maestro covers the UI flows later. Its
// smoke flow also asserts what the page shows.
import { APP_ID, ROOT } from "../../../dev-stack/src/config.ts";
import { adbPath, SERIAL } from "../../../dev-stack/src/android.ts";
import { bootedSimulator } from "../../../dev-stack/src/ios.ts";
import { commandExists } from "../../../dev-stack/src/proc.ts";

export type Platform = "ios" | "android";

export interface NativeDriver {
  readonly platform: Platform;
  /** Id Maestro and the tools use: simulator UDID or emulator serial. */
  readonly deviceId: string;
  /** Starts the app from scratch. The caller clears the api's probes first. */
  relaunch(): Promise<void>;
  startRecording(): Promise<void>;
  /** Stops the recording. Keeps the file in `dir` only if `keep`. */
  stopRecording(dir: string, keep: boolean): Promise<void>;
  /** Screenshot and device log, for a failed run. */
  collect(dir: string): Promise<void>;
}

async function text(command: string, args: string[]): Promise<string> {
  const result = await new Deno.Command(command, {
    args,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  const decoder = new TextDecoder();
  if (!result.success) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${decoder.decode(result.stderr)}`,
    );
  }
  return decoder.decode(result.stdout);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class IosDriver implements NativeDriver {
  readonly platform = "ios";
  #recording: Deno.ChildProcess | undefined;
  readonly #file: string;

  constructor(readonly deviceId: string, scratch: string) {
    this.#file = `${scratch}/ios.mp4`;
  }

  async relaunch(): Promise<void> {
    await text("xcrun", [
      "simctl",
      "launch",
      "--terminate-running-process",
      this.deviceId,
      APP_ID,
    ]);
  }

  startRecording(): Promise<void> {
    this.#recording = new Deno.Command("xcrun", {
      args: [
        "simctl",
        "io",
        this.deviceId,
        "recordVideo",
        "--codec=h264",
        "--force",
        this.#file,
      ],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    }).spawn();
    return Promise.resolve();
  }

  async stopRecording(dir: string, keep: boolean): Promise<void> {
    if (!this.#recording) return;
    // simctl finalizes the file when it gets SIGINT.
    this.#recording.kill("SIGINT");
    await this.#recording.status;
    this.#recording = undefined;
    if (keep) await Deno.copyFile(this.#file, `${dir}/ios.mp4`);
    await Deno.remove(this.#file).catch(() => {});
  }

  async collect(dir: string): Promise<void> {
    await text("xcrun", [
      "simctl",
      "io",
      this.deviceId,
      "screenshot",
      `${dir}/ios.png`,
    ]);
    const log = await text("xcrun", [
      "simctl",
      "spawn",
      this.deviceId,
      "log",
      "show",
      "--last",
      "15m",
      "--style",
      "compact",
      "--predicate",
      'process == "App" OR process == "WebContent" OR process == "Networking"',
    ]);
    await Deno.writeTextFile(`${dir}/ios-device.log`, log);
  }
}

class AndroidDriver implements NativeDriver {
  readonly platform = "android";
  readonly deviceId = SERIAL;
  readonly #scratch: string;
  #recording: Deno.ChildProcess | undefined;

  constructor(scratch: string) {
    this.#scratch = scratch;
  }

  #adb(...args: string[]): Promise<string> {
    return text(adbPath(), ["-s", SERIAL, ...args]);
  }

  async relaunch(): Promise<void> {
    await this.#adb("logcat", "-c");
    await this.#adb("shell", "am", "force-stop", APP_ID);
    await this.#adb("shell", "am", "start", "-n", `${APP_ID}/.MainActivity`);
  }

  startRecording(): Promise<void> {
    // `screenrecord` stops itself after three minutes.
    // TODO(NAT-03): chain recordings once a flow runs longer than that.
    this.#recording = new Deno.Command(adbPath(), {
      args: [
        "-s",
        SERIAL,
        "shell",
        "screenrecord",
        "--time-limit",
        "180",
        "/sdcard/e2e.mp4",
      ],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    }).spawn();
    return Promise.resolve();
  }

  async stopRecording(dir: string, keep: boolean): Promise<void> {
    if (!this.#recording) return;
    // SIGINT inside the emulator makes `screenrecord` write the file's end.
    await this.#adb("shell", "pkill", "-SIGINT", "screenrecord").catch(
      () => {},
    );
    await Promise.race([this.#recording.status, sleep(5000)]);
    try {
      this.#recording.kill("SIGKILL");
    } catch {
      // Already gone.
    }
    this.#recording = undefined;
    await sleep(1500);
    if (keep) {
      await this.#adb("pull", "/sdcard/e2e.mp4", `${dir}/android.mp4`)
        .catch((e) => console.error(String(e)));
    }
    await this.#adb("shell", "rm", "-f", "/sdcard/e2e.mp4").catch(() => {});
  }

  async collect(dir: string): Promise<void> {
    const shot = await new Deno.Command(adbPath(), {
      args: ["-s", SERIAL, "exec-out", "screencap", "-p"],
      stdout: "piped",
      stderr: "piped",
    }).output();
    if (shot.success) await Deno.writeFile(`${dir}/android.png`, shot.stdout);
    await Deno.writeTextFile(
      `${dir}/android-logcat.log`,
      await this.#adb("logcat", "-d", "-v", "threadtime"),
    );
  }
}

export async function createDriver(
  platform: Platform,
  scratch: string,
): Promise<NativeDriver> {
  await Deno.mkdir(scratch, { recursive: true });
  if (platform === "android") return new AndroidDriver(scratch);
  const udid = await bootedSimulator();
  if (!udid) {
    throw new Error(
      "The jetlag-dev simulator isn't booted after the stack came up",
    );
  }
  return new IosDriver(udid, scratch);
}

/**
 * Runs the Maestro flows (05 §11.4) on the device. Maestro is a system tool
 * (https://maestro.mobile.dev), not an npm package. Without it the flows are
 * skipped, unless `E2E_REQUIRE_MAESTRO=1`, which CI sets.
 */
export async function runMaestro(
  driver: NativeDriver,
  outDir: string,
): Promise<"ran" | "skipped"> {
  if (!await commandExists("maestro")) {
    if (Deno.env.get("E2E_REQUIRE_MAESTRO") === "1") {
      throw new Error(
        "maestro isn't installed and E2E_REQUIRE_MAESTRO=1. " +
          "Install it from https://maestro.mobile.dev.",
      );
    }
    console.log("[e2e] maestro isn't installed, skipping the Maestro flows");
    return "skipped";
  }
  const result = await new Deno.Command("maestro", {
    args: [
      "--device",
      driver.deviceId,
      "test",
      "--format=junit",
      `--output=${outDir}/maestro-${driver.platform}.xml`,
      `--debug-output=${outDir}/maestro-${driver.platform}`,
      `${ROOT}tools/e2e/maestro`,
    ],
    cwd: ROOT,
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!result.success) throw new Error(`maestro failed (exit ${result.code})`);
  return "ran";
}
