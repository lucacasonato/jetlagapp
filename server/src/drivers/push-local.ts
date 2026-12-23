// `PUSH=local` (05 §17.4). iOS goes to the booted simulator with
// `xcrun simctl push`, carrying the APNs payload production would send.
// Android goes to the emulator with `adb shell am broadcast` to the debug
// `DevPushReceiver` (NAT-05), carrying the FCM data payload. Web pushes are
// only recorded: Playwright hands them to the service worker through the
// DevTools protocol.
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
  RecordedPush,
} from "./push.ts";
import { buildApnsPayload } from "./push-apns.ts";
import { buildFcmData } from "./push-fcm.ts";

/** Runs a command with `stdin` and reports how it ended. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  stdin?: string,
) => Promise<{ code: number }>;

/** Broadcast action the debug receiver listens for. */
export const DEV_PUSH_ACTION = "app.jetlag.debug.DEV_PUSH";

const SIMULATOR_UDID = /^[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}$/i;
const ADB_SERIAL = /^(emulator-\d+|\d{1,3}(\.\d{1,3}){3}:\d+)$/;

/** Runs commands with Deno. Needs `--allow-run=xcrun,adb`. */
export const denoCommandRunner: CommandRunner = async (
  command,
  args,
  stdin,
) => {
  const child = new Deno.Command(command, {
    args: [...args],
    stdin: stdin === undefined ? "null" : "piped",
    stdout: "null",
    stderr: "null",
  }).spawn();
  if (stdin !== undefined) {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(stdin));
    await writer.close();
  }
  return { code: (await child.status).code };
};

export interface LocalPushOptions {
  now: () => Temporal.Instant;
  run: CommandRunner;
}

export class LocalPushProvider implements PushProvider {
  readonly sent: RecordedPush[] = [];
  readonly #options: LocalPushOptions;

  constructor(options: LocalPushOptions) {
    this.#options = options;
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message, sentAt: this.#options.now() });
    switch (target.platform) {
      case "ios":
        return await this.#ios(target, message);
      case "android":
        return await this.#android(target, message);
      case "web":
        return { status: "delivered" };
    }
  }

  async #ios(target: PushTarget, message: PushMessage): Promise<PushResult> {
    if (target.bundleId === undefined) {
      return { status: "failed", retryable: false };
    }
    // The token is the simulator's UDID. Anything else goes to the booted one.
    const device = SIMULATOR_UDID.test(target.token) ? target.token : "booted";
    return await this.#command("xcrun", [
      "simctl",
      "push",
      device,
      target.bundleId,
      "-",
    ], JSON.stringify(buildApnsPayload(message)));
  }

  async #android(
    target: PushTarget,
    message: PushMessage,
  ): Promise<PushResult> {
    if (target.bundleId === undefined) {
      return { status: "failed", retryable: false };
    }
    const serial = ADB_SERIAL.test(target.token) ? ["-s", target.token] : [];
    return await this.#command("adb", [
      ...serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      DEV_PUSH_ACTION,
      "-p",
      target.bundleId,
      "--es",
      "payload",
      shellQuote(JSON.stringify(buildFcmData(message))),
    ]);
  }

  async #command(
    command: string,
    args: readonly string[],
    stdin?: string,
  ): Promise<PushResult> {
    try {
      const { code } = await this.#options.run(command, args, stdin);
      // Nothing is booted or the app isn't installed: a developer problem.
      return code === 0
        ? { status: "delivered" }
        : { status: "failed", retryable: false };
    } catch {
      return { status: "failed", retryable: false };
    }
  }
}

/** `adb shell` joins its arguments and the device shell parses them again. */
function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
