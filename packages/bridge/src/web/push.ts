// Web Push subscription (05 §7.1, §1.8). The service worker that shows
// notifications lives in `apps/web` (CLI-05). It reports taps and received
// pushes as `push.events.v1` through a module the app adds with
// `WebBridgeOptions.modules`. `push.local.v1` has no web implementation.
import { BridgeError } from "../errors.ts";
import type { NotifPermission, PushRegistration } from "../schemas.ts";
import type { ServiceWorkerRegistrationLike, WebEnv } from "./env.ts";
import { emptyModule } from "./module.ts";
import type { WebModule } from "./module.ts";

export interface WebPushOptions {
  /** VAPID public key, base64url. Without it `push.register.v1` is off. */
  vapidPublicKey: string;
  /** Defaults to `navigator.serviceWorker.ready`. */
  serviceWorkerRegistration?: () => Promise<ServiceWorkerRegistrationLike>;
}

function mapPermission(permission: string): NotifPermission {
  return {
    authorization: permission === "granted"
      ? "granted"
      : permission === "denied"
      ? "denied"
      : "notDetermined",
    timeSensitive: false,
  };
}

export function decodeBase64Url(
  input: string,
  atob: (data: string) => string,
): Uint8Array {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    Math.ceil(input.length / 4) * 4,
    "=",
  );
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function createPushModule(
  env: WebEnv,
  options: WebPushOptions | undefined,
): WebModule {
  const notification = env.Notification;
  if (!notification) return emptyModule();

  const permissionStatus = () =>
    Promise.resolve(mapPermission(notification.permission));

  const module: WebModule = {
    capabilities: ["push.permission.v1"],
    groups: { push: { permissionStatus } },
    events: {},
  };

  const swRegistration = options?.serviceWorkerRegistration ??
    (env.navigator.serviceWorker
      ? () => env.navigator.serviceWorker!.ready
      : undefined);
  const atob = env.atob;
  if (!options || !swRegistration || !atob) return module;

  const register = async (): Promise<PushRegistration> => {
    let permission = notification.permission;
    if (permission === "default") {
      permission = await notification.requestPermission();
    }
    if (permission !== "granted") {
      throw new BridgeError(
        "permissionDenied",
        "notification permission not granted",
      );
    }
    const registration = await swRegistration();
    const subscription = (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeBase64Url(options.vapidPublicKey, atob),
      }));
    const json = subscription.toJSON();
    const p256dh = json.keys?.["p256dh"];
    const auth = json.keys?.["auth"];
    if (!json.endpoint || !p256dh || !auth) {
      throw new BridgeError("failed", "push subscription is missing its keys");
    }
    // `expirationTime` is an epoch number, so it is dropped here.
    return {
      provider: "webpush",
      endpoint: json.endpoint,
      keys: { p256dh, auth },
    };
  };

  module.capabilities.push("push.register.v1");
  module.groups.push!.register = register;
  return module;
}
