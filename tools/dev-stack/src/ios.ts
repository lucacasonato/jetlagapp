import { APP_ID, DEVICE_NAME, NATIVE, TLS } from "./config.ts";
import { capture, run, runLogged } from "./proc.ts";
import type { NativeDevice, NativeOptions } from "./native.ts";

type Simulator = {
  udid: string;
  name: string;
  state: string;
  isAvailable: boolean;
};

const simctl = (...args: string[]) => capture("xcrun", ["simctl", ...args]);

async function listSimulators(): Promise<Simulator[]> {
  const json = JSON.parse(await simctl("list", "devices", "-j")) as {
    devices: Record<string, Simulator[]>;
  };
  return Object.values(json.devices).flat();
}

/** Compares dotted versions such as `26.3` and `18.6.1`. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Finds the simulator named for this stack, or creates it on the newest iOS runtime. */
async function ensureSimulator(): Promise<Simulator> {
  const existing = (await listSimulators()).find((d) =>
    d.name === DEVICE_NAME && d.isAvailable
  );
  if (existing) return existing;

  const runtimes = (JSON.parse(await simctl("list", "runtimes", "-j")) as {
    runtimes: {
      identifier: string;
      version: string;
      platform: string;
      isAvailable: boolean;
    }[];
  }).runtimes.filter((r) => r.platform === "iOS" && r.isAvailable);
  runtimes.sort((a, b) => compareVersions(b.version, a.version));
  const runtime = runtimes[0];
  if (!runtime) {
    throw new Error(
      "No iOS simulator runtime is installed (Xcode > Settings > Components)",
    );
  }

  const types = (JSON.parse(await simctl("list", "devicetypes", "-j")) as {
    devicetypes: { identifier: string; name: string; productFamily: string }[];
  }).devicetypes.filter((t) => t.productFamily === "iPhone");
  const type = types.find((t) => t.name === "iPhone 17") ?? types.at(-1);
  if (!type) throw new Error("No iPhone simulator device type is installed");

  console.log(
    `[ios] creating simulator ${DEVICE_NAME} (${type.name}, iOS ${runtime.version})`,
  );
  const udid = await simctl(
    "create",
    DEVICE_NAME,
    type.identifier,
    runtime.identifier,
  );
  return { udid, name: DEVICE_NAME, state: "Shutdown", isAvailable: true };
}

/** iOS simulator of the local stack (05 §17.3). */
export class IosDevice implements NativeDevice {
  readonly name = "ios";
  udid = "";
  #startedByUs = false;

  constructor(private readonly options: NativeOptions) {}

  async prepare(): Promise<void> {
    const simulator = await ensureSimulator();
    this.udid = simulator.udid;
    await Promise.all([this.#boot(simulator), this.#build()]);
    // The simulator shares the host's network, so `localhost` needs no setup
    // beyond trusting the mkcert root.
    await simctl("keychain", this.udid, "add-root-cert", TLS.ca);
    console.log("[ios] mkcert root installed in the simulator keychain");
    await simctl("install", this.udid, NATIVE.iosApp);
    console.log(`[ios] installed ${APP_ID}`);
  }

  async #boot(simulator: Simulator): Promise<void> {
    if (simulator.state !== "Booted") {
      console.log(`[ios] booting ${DEVICE_NAME} (${this.udid})`);
      this.#startedByUs = true;
      await simctl("boot", this.udid);
    }
    await simctl("bootstatus", this.udid);
    if (!this.options.headless) {
      await run("open", [
        "-a",
        "Simulator",
        "--args",
        "-CurrentDeviceUDID",
        this.udid,
      ], {
        quiet: true,
      });
    }
  }

  async #build(): Promise<void> {
    console.log("[ios] building the debug shell");
    await Deno.mkdir(NATIVE.logDir, { recursive: true });
    await runLogged(NATIVE.iosBuildScript, ["Debug"], {
      logFile: `${NATIVE.logDir}/ios-build.log`,
    });
  }

  async launch(): Promise<void> {
    await simctl("launch", "--terminate-running-process", this.udid, APP_ID);
    // Capacitor on iOS doesn't log the web view console, so the bundle has no
    // machine check here. `xcrun simctl io <udid> screenshot x.png` shows the
    // placeholder page and its api line.
    console.log(`[ios] launched ${APP_ID}`);
  }

  describe(): string {
    return `ios      ${DEVICE_NAME} (${this.udid}), ${APP_ID}`;
  }

  async stop(): Promise<void> {
    if (!this.udid || !this.#startedByUs || this.options.keepDevices) return;
    await simctl("shutdown", this.udid).catch((e) => console.error(String(e)));
  }
}

/** UDID of the booted `jetlag-dev` simulator, if there is one. */
export async function bootedSimulator(): Promise<string | undefined> {
  return (await listSimulators()).find((d) =>
    d.name === DEVICE_NAME && d.state === "Booted"
  )?.udid;
}
