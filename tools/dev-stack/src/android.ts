import {
  APP_ID,
  DEVICE_NAME,
  EMULATOR_PORT,
  NATIVE,
  REVERSE_PORTS,
  TLS,
} from "./config.ts";
import { capture, runLogged, waitFor } from "./proc.ts";
import type { NativeDevice, NativeOptions } from "./native.ts";

export const SERIAL = `emulator-${EMULATOR_PORT}`;

const home = () => Deno.env.get("HOME") ?? "";

export function sdkRoot(): string {
  return Deno.env.get("ANDROID_HOME") ?? Deno.env.get("ANDROID_SDK_ROOT") ??
    `${home()}/Library/Android/sdk`;
}

function avdHome(): string {
  return Deno.env.get("ANDROID_AVD_HOME") ??
    `${Deno.env.get("ANDROID_USER_HOME") ?? `${home()}/.android`}/avd`;
}

export const adbPath = (sdk = sdkRoot()) => `${sdk}/platform-tools/adb`;

export type SystemImage = { api: string; tag: string; abi: string };

/**
 * Picks the system image for the AVD. Only `google_apis` images allow
 * `adb root`, which is how the mkcert root gets into the user CA store without
 * clicking through Settings (Google Play images are production builds). Takes
 * the newest API level.
 */
export function chooseImage(images: SystemImage[], abi: string): SystemImage {
  const candidates = images.filter((i) =>
    i.tag === "google_apis" && i.abi === abi
  );
  candidates.sort((a, b) =>
    Number(b.api.replace("android-", "")) -
    Number(a.api.replace("android-", ""))
  );
  const image = candidates[0];
  if (!image) {
    throw new Error(
      `No google_apis ${abi} system image is installed. Install one with ` +
        "`sdkmanager 'system-images;android-36;google_apis;" + abi + "'`. " +
        "Google Play images can't be rooted, so the mkcert root can't be " +
        "installed on them without UI automation.",
    );
  }
  return image;
}

/** `config.ini` of the AVD: a Pixel 9 without a skin or snapshots. */
export function avdConfig(image: SystemImage): string {
  return [
    `AvdId=${DEVICE_NAME}`,
    "PlayStore.enabled=false",
    `abi.type=${image.abi}`,
    "avd.ini.displayname=Jet Lag dev",
    "avd.ini.encoding=UTF-8",
    "disk.dataPartition.size=6G",
    "fastboot.forceColdBoot=no",
    "fastboot.forceFastBoot=yes",
    "hw.accelerometer=yes",
    "hw.arc=false",
    "hw.audioInput=yes",
    "hw.battery=yes",
    "hw.camera.back=virtualscene",
    "hw.camera.front=emulated",
    `hw.cpu.arch=${image.abi.startsWith("arm") ? "arm64" : "x86_64"}`,
    "hw.cpu.ncore=4",
    "hw.device.manufacturer=Google",
    "hw.device.name=pixel_9",
    "hw.gps=yes",
    "hw.gpu.enabled=yes",
    "hw.gpu.mode=auto",
    "hw.gyroscope=yes",
    "hw.initialOrientation=portrait",
    "hw.keyboard=yes",
    "hw.lcd.density=420",
    "hw.lcd.height=2424",
    "hw.lcd.width=1080",
    "hw.mainKeys=no",
    "hw.ramSize=2048",
    "hw.sdCard=no",
    `image.sysdir.1=system-images/${image.api}/${image.tag}/${image.abi}/`,
    "runtime.network.latency=none",
    "runtime.network.speed=full",
    "showDeviceFrame=no",
    `tag.display=Google APIs`,
    `tag.id=${image.tag}`,
    `target=${image.api}`,
    "vm.heapSize=228",
    "",
  ].join("\n");
}

async function installedImages(sdk: string): Promise<SystemImage[]> {
  const images: SystemImage[] = [];
  const root = `${sdk}/system-images`;
  try {
    for await (const api of Deno.readDir(root)) {
      for await (const tag of Deno.readDir(`${root}/${api.name}`)) {
        for await (
          const abi of Deno.readDir(`${root}/${api.name}/${tag.name}`)
        ) {
          images.push({ api: api.name, tag: tag.name, abi: abi.name });
        }
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return images;
}

/** Creates the AVD if it doesn't exist. `avdmanager` isn't needed for this. */
async function ensureAvd(sdk: string): Promise<void> {
  const dir = avdHome();
  const ini = `${dir}/${DEVICE_NAME}.ini`;
  try {
    await Deno.stat(ini);
    return;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  const abi = Deno.build.arch === "aarch64" ? "arm64-v8a" : "x86_64";
  const image = chooseImage(await installedImages(sdk), abi);
  console.log(
    `[android] creating AVD ${DEVICE_NAME} (${image.api} ${image.tag})`,
  );
  const avd = `${dir}/${DEVICE_NAME}.avd`;
  await Deno.mkdir(avd, { recursive: true });
  await Deno.writeTextFile(`${avd}/config.ini`, avdConfig(image));
  await Deno.writeTextFile(
    ini,
    `avd.ini.encoding=UTF-8\npath=${avd}\npath.rel=avd/${DEVICE_NAME}.avd\ntarget=${image.api}\n`,
  );
}

/** Android emulator of the local stack (05 §17.3). */
export class AndroidDevice implements NativeDevice {
  readonly name = "android";
  readonly #sdk = sdkRoot();
  #startedByUs = false;
  #emulator: Deno.ChildProcess | undefined;

  constructor(private readonly options: NativeOptions) {}

  adb(...args: string[]): Promise<string> {
    return capture(adbPath(this.#sdk), ["-s", SERIAL, ...args]);
  }

  async prepare(): Promise<void> {
    try {
      await Deno.stat(`${this.#sdk}/emulator/emulator`);
    } catch {
      throw new Error(
        `Android emulator not found in ${this.#sdk}. Set ANDROID_HOME to the SDK.`,
      );
    }
    await ensureAvd(this.#sdk);
    await Promise.all([this.#boot(), this.#build()]);
    await this.#installRoot();
    // After the root step: restarting adbd drops reverse mappings.
    for (const port of REVERSE_PORTS) {
      await this.adb("reverse", `tcp:${port}`, `tcp:${port}`);
    }
    console.log(`[android] adb reverse for ports ${REVERSE_PORTS.join(", ")}`);
    await this.adb("install", "-r", "-t", NATIVE.androidApk);
    console.log(`[android] installed ${APP_ID}`);
  }

  async #boot(): Promise<void> {
    if (!await emulatorRunning()) {
      console.log(`[android] booting ${DEVICE_NAME} (${SERIAL})`);
      this.#startedByUs = true;
      await Deno.mkdir(NATIVE.logDir, { recursive: true });
      // Through `sh` so the emulator writes its log itself and keeps running
      // when the supervisor exits with --keep-devices.
      this.#emulator = new Deno.Command("/bin/sh", {
        env: { EMULATOR_LOG: `${NATIVE.logDir}/emulator.log` },
        args: [
          "-c",
          'exec "$0" "$@" >"$EMULATOR_LOG" 2>&1',
          `${this.#sdk}/emulator/emulator`,
          "-avd",
          DEVICE_NAME,
          "-port",
          String(EMULATOR_PORT),
          "-no-snapshot-save",
          "-no-boot-anim",
          "-no-audio",
          ...(this.options.headless ? ["-no-window"] : []),
        ],
        stdin: "null",
        stdout: "null",
        stderr: "null",
      }).spawn();
      this.#emulator.unref();
    }
    await waitFor("the emulator to boot", async () => {
      if ((await this.adb("shell", "getprop", "sys.boot_completed")) !== "1") {
        throw new Error("still booting");
      }
      await this.adb("shell", "pm", "path", "android");
    }, { timeout: Temporal.Duration.from({ minutes: 4 }) });
  }

  async #build(): Promise<void> {
    console.log("[android] building the debug shell");
    await Deno.mkdir(NATIVE.logDir, { recursive: true });
    await runLogged(NATIVE.androidBuildScript, ["assembleDebug"], {
      logFile: `${NATIVE.logDir}/android-build.log`,
      env: { ANDROID_HOME: this.#sdk },
    });
  }

  /**
   * Puts the mkcert root into the user CA store (`cacerts-added`), which only
   * the debug variant's network security config trusts. Needs `adb root`, so
   * only `google_apis` images work.
   */
  async #installRoot(): Promise<void> {
    const hash = await capture("openssl", [
      "x509",
      "-subject_hash_old",
      "-noout",
      "-in",
      TLS.ca,
    ]);
    const target = `/data/misc/user/0/cacerts-added/${hash}.0`;
    try {
      // Right after boot adbd may still restart and answer "closed".
      await waitFor("adb root", async () => {
        await this.adb("root");
      }, {
        timeout: Temporal.Duration.from({ seconds: 30 }),
        interval: Temporal.Duration.from({ seconds: 2 }),
      });
    } catch (error) {
      throw new Error(
        `adb root failed. Use a google_apis system image, not Google Play. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    await waitFor("adbd as root", async () => {
      if ((await this.adb("shell", "id", "-u")) !== "0") {
        throw new Error("not root yet");
      }
    });
    if (
      await this.adb("shell", `[ -f ${target} ] && echo yes || echo no`) ===
        "yes"
    ) {
      console.log("[android] mkcert root already in the user CA store");
    } else {
      await this.adb("push", TLS.ca, "/data/local/tmp/jetlag-dev-root.pem");
      await this.adb(
        "shell",
        [
          "mkdir -p /data/misc/user/0/cacerts-added",
          "chown system:system /data/misc/user/0/cacerts-added",
          "chmod 775 /data/misc/user/0/cacerts-added",
          `cp /data/local/tmp/jetlag-dev-root.pem ${target}`,
          `chown system:system ${target}`,
          `chmod 644 ${target}`,
          "restorecon -R /data/misc/user/0/cacerts-added",
          "rm /data/local/tmp/jetlag-dev-root.pem",
        ].join(" && "),
      );
      console.log("[android] mkcert root installed in the user CA store");
    }
    await this.adb("unroot");
    await waitFor("adbd to restart", async () => {
      if ((await this.adb("shell", "id", "-u")) === "0") {
        throw new Error("still root");
      }
    });
  }

  async launch(): Promise<void> {
    // Cleared first so the probe below is from this launch.
    await this.adb("logcat", "-c");
    await this.adb("shell", "am", "force-stop", APP_ID);
    await this.adb("shell", "am", "start", "-n", `${APP_ID}/.MainActivity`);
    console.log(`[android] launched ${APP_ID}`);
    await this.#expectProbe();
  }

  /** The placeholder bundle logs the result of a request to the api (`apps/native/placeholder`). */
  async #expectProbe(): Promise<void> {
    try {
      await waitFor("the web bundle's api check", async () => {
        const log = await this.adb("logcat", "-d", "-s", "Capacitor/Console:I");
        const line = log.split("\n").find((l) =>
          /jetlag-dev-probe: api/.test(l)
        );
        if (!line) throw new Error("no output yet");
        console.log(
          `[android] bundle: ${line.slice(line.indexOf("jetlag-dev-probe"))}`,
        );
      }, { timeout: Temporal.Duration.from({ seconds: 30 }) });
    } catch (error) {
      console.log(
        `[android] ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  describe(): string {
    return `android  ${DEVICE_NAME} (${SERIAL}), ${APP_ID}`;
  }

  async stop(): Promise<void> {
    if (!this.#startedByUs || this.options.keepDevices) return;
    await this.adb("emu", "kill").catch((e) => console.error(String(e)));
    await this.#emulator?.status.catch(() => {});
  }
}

/** Whether the `jetlag-dev` emulator is running. */
export async function emulatorRunning(): Promise<boolean> {
  const devices = await capture(adbPath(), ["devices"]);
  return devices.split("\n").some((l) => l.startsWith(`${SERIAL}\t`));
}
