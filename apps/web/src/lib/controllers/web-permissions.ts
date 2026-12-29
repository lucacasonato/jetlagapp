// What a browser can say about a permission and ask for (03 §3.4, web column).
// The browser APIs are passed in, so the tests drive it with fakes.
import type { JetlagBridge } from "@jetlag/bridge";
import type { PrimerKind, PrimerState } from "@jetlag/ui";
import type { PermissionBackend } from "./primers.ts";

/** The part of `beforeinstallprompt` the install primer uses. */
export interface InstallPrompt {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface BrowserEnv {
  notification?: {
    permission: "default" | "denied" | "granted";
    requestPermission(): Promise<"default" | "denied" | "granted">;
  } | undefined;
  /** `navigator.permissions.query`. Some browsers lack some names. */
  query?:
    | ((name: "geolocation" | "camera") => Promise<{ state: string }>)
    | undefined;
  /** One position request: the way to make the browser ask. */
  locate?: (() => Promise<void>) | undefined;
  /** One camera request, stopped at once. */
  openCamera?: (() => Promise<void>) | undefined;
  /** The captured `beforeinstallprompt`. */
  installPrompt?: (() => InstallPrompt | undefined) | undefined;
  /** Running as an installed app already. */
  standalone?: (() => boolean) | undefined;
}

function stateOf(value: string): PrimerState {
  if (value === "granted") return "granted";
  if (value === "denied") return "denied";
  return "notAsked";
}

export function webBackend(env: BrowserEnv): PermissionBackend {
  async function queried(name: "geolocation" | "camera"): Promise<PrimerState> {
    try {
      const result = await env.query?.(name);
      return result === undefined ? "notAsked" : stateOf(result.state);
    } catch {
      // Not every browser knows every name.
      return "notAsked";
    }
  }

  return {
    async status(kind) {
      switch (kind) {
        case "notifications":
          return env.notification === undefined
            ? "denied"
            : env.notification.permission === "default"
            ? "notAsked"
            : stateOf(env.notification.permission);
        case "locationWhileUsing":
        case "locationRun":
          return await queried("geolocation");
        case "camera":
          return await queried("camera");
        case "pwaInstall":
          return env.standalone?.() === true ? "granted" : "notAsked";
        case "motion":
          // A page has no motion permission to ask for here.
          return "granted";
      }
    },
    async request(kind: PrimerKind) {
      switch (kind) {
        case "notifications": {
          if (env.notification === undefined) return "denied";
          return stateOf(await env.notification.requestPermission());
        }
        case "locationWhileUsing":
        case "locationRun":
          try {
            await env.locate?.();
          } catch {
            // A refusal and a failed fix both end here: ask what it says now.
          }
          return await queried("geolocation");
        case "camera":
          try {
            await env.openCamera?.();
          } catch {
            // As above.
          }
          return await queried("camera");
        case "pwaInstall": {
          const install = env.installPrompt?.();
          if (install === undefined) return "denied";
          await install.prompt();
          return (await install.userChoice).outcome === "accepted"
            ? "granted"
            : "denied";
        }
        case "motion":
          return "granted";
      }
    },
  };
}

/**
 * What the shell says about the location permission, in the browser API's
 * words. In a shell the permission is the app's own, asked and read through
 * the bridge: the web view's own geolocation would ask for "localhost" again.
 */
export async function shellGeolocationState(
  location: Pick<JetlagBridge["location"], "permissionStatus">,
): Promise<"granted" | "denied" | "prompt"> {
  const { authorization } = await location.permissionStatus();
  return authorization === "whenInUse"
    ? "granted"
    : authorization === "notDetermined"
    ? "prompt"
    : "denied";
}

/** `env`, with the location permission read and asked through the shell. */
export function withShellLocation(
  env: BrowserEnv,
  location: Pick<
    JetlagBridge["location"],
    "permissionStatus" | "requestPermission"
  >,
): BrowserEnv {
  return {
    ...env,
    query: async (name) =>
      name === "geolocation"
        ? { state: await shellGeolocationState(location) }
        : await env.query!(name),
    locate: async () => {
      await location.requestPermission("whenInUse");
    },
  };
}

/** The browser's own APIs, for the running page. */
export function browserEnv(): BrowserEnv {
  let install: InstallPrompt | undefined;
  addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    install = event as unknown as InstallPrompt;
  });
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  return {
    notification: typeof Notification === "undefined" ? undefined : {
      get permission() {
        return Notification.permission;
      },
      requestPermission: () => Notification.requestPermission(),
    },
    query: nav?.permissions === undefined
      ? undefined
      : (name) => nav.permissions.query({ name }),
    locate: nav?.geolocation === undefined
      ? undefined
      : () =>
        new Promise<void>((resolve, reject) => {
          nav.geolocation.getCurrentPosition(
            () => resolve(),
            (error) => reject(new Error(String(error.code))),
            { maximumAge: 60_000, timeout: 10_000 },
          );
        }),
    openCamera: nav?.mediaDevices === undefined ? undefined : async () => {
      const stream = await nav.mediaDevices.getUserMedia({ video: true });
      for (const track of stream.getTracks()) track.stop();
    },
    installPrompt: () => install,
    standalone: () => matchMedia("(display-mode: standalone)").matches,
  };
}
