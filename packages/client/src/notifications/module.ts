// `bridge.push` for the native bridge (05 §1.7), on top of the `JetlagPush`
// plugin. Payloads from the shell are validated here, so a bad one fails loudly
// in one place instead of reaching a screen.
import {
  BridgeError,
  LocalNotification,
  NotifPermission,
  PushReceived,
  PushRegistration,
  PushTap,
} from "@jetlag/bridge";
import type { BridgeErrorCode, BridgeModule, Handle } from "@jetlag/bridge";
import type { PushPort, PushPortEvent } from "./port.ts";

export interface NativePushModuleOptions {
  port: PushPort;
}

/** The part of a Zod schema this module uses. */
interface Schema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false };
}

function parse<T>(schema: Schema<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BridgeError("failed", `invalid ${what} from the shell`);
  }
  return result.data;
}

const CODES: readonly BridgeErrorCode[] = [
  "unsupported",
  "permissionDenied",
  "cancelled",
  "notFound",
  "busy",
  "failed",
];

/** The plugin rejects with `{ message, code }`; screens expect a `BridgeError`. */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    const { code, message } = error as { code?: unknown; message?: unknown };
    const known = CODES.find((c) => c === code);
    throw new BridgeError(
      known ?? "failed",
      typeof message === "string" ? message : "push call failed",
      { cause: error },
    );
  }
}

export function createNativePushModule(
  options: NativePushModuleOptions,
): BridgeModule {
  const { port } = options;

  function subscribe<T>(event: PushPortEvent, schema: Schema<T>) {
    return (callback: (payload: T) => void): Handle => {
      const listening = port.addListener(event, (raw) => {
        const result = schema.safeParse(raw);
        // A payload the schema rejects is dropped: nothing sensible to route.
        if (result.success) callback(result.data);
      });
      // The plugin hands the handle back asynchronously.
      let removed = false;
      return {
        remove() {
          if (removed) return;
          removed = true;
          void listening.then((handle) => handle.remove(), () => {});
        },
      };
    };
  }

  return {
    capabilities: [
      "push.register.v1",
      "push.permission.v1",
      "push.local.v1",
      "push.events.v1",
    ],
    groups: {
      push: {
        async register() {
          return parse(
            PushRegistration,
            await call(() => port.register()),
            "registration",
          );
        },
        async permissionStatus() {
          return parse(
            NotifPermission,
            await call(() => port.permissionStatus()),
            "permission",
          );
        },
        async scheduleLocal(notifications) {
          const checked = notifications.map((n) =>
            parse(LocalNotification, n, "local notification")
          );
          await call(() => port.scheduleLocal({ notifications: checked }));
        },
        async cancelLocal(ids) {
          await call(() => port.cancelLocal({ ids }));
        },
      },
    },
    events: {
      "push.tap": subscribe("tap", PushTap),
      "push.received": subscribe("received", PushReceived),
      "push.tokenRefresh": subscribe("tokenRefresh", PushRegistration),
    },
  };
}
