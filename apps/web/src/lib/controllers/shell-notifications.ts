// Notifications in a shell (03 §3.4, 05 §1.7). The web view has no
// `Notification` of its own to ask: on Android it is missing or fixed at
// "denied", so the primer read "blocked" and never reached the system prompt.
// In a shell the permission is the app's, read and asked through
// `bridge.push`, and read again every time it matters: the person can change
// it in the system settings and come back.
import type {
  JetlagBridge,
  NotifPermission,
  PushRegistration,
} from "@jetlag/bridge";
import type { PrimerKind, PrimerState } from "@jetlag/ui";
import type { PermissionBackend } from "./primers.ts";

/** What the shell says, in the primer's words. */
export function notificationStateOf(
  authorization: NotifPermission["authorization"],
): PrimerState {
  return authorization === "granted"
    ? "granted"
    : authorization === "denied"
    ? "denied"
    : "notAsked";
}

export interface ShellNotifications {
  push: Pick<JetlagBridge["push"], "permissionStatus" | "register">;
  /** `bridge.ui.openSettings`, when the shell has it. */
  openSettings?:
    | ((kind: "app" | "notifications" | "location") => void)
    | undefined;
  /** A registration the shell made, for the server. */
  onRegistration?: ((registration: PushRegistration) => void) | undefined;
}

/**
 * `backend`, with notifications read and asked through the shell. The other
 * kinds stay as they were. "Open settings" goes to the app's notification
 * settings for notifications, and to the app's page for the rest.
 */
export function withShellNotifications(
  backend: PermissionBackend,
  shell: ShellNotifications,
): PermissionBackend {
  const read = async (): Promise<PrimerState> =>
    notificationStateOf((await shell.push.permissionStatus()).authorization);
  const { openSettings } = shell;
  return {
    async status(kind) {
      return kind === "notifications"
        ? await read()
        : await backend.status(kind);
    },
    async request(kind: PrimerKind) {
      if (kind !== "notifications") return await backend.request(kind);
      try {
        shell.onRegistration?.(await shell.push.register());
      } catch {
        // A refusal, or no token yet: what the system says now is the answer.
      }
      return await read();
    },
    ...(openSettings === undefined ? {} : {
      openSettings(kind: PrimerKind) {
        openSettings(
          kind === "notifications"
            ? "notifications"
            : kind === "locationWhileUsing" || kind === "locationRun"
            ? "location"
            : "app",
        );
        return Promise.resolve();
      },
    }),
  };
}

/** What a sync needs: the shell, and a way to tell the server. */
export interface PushSyncOptions {
  push: Pick<JetlagBridge["push"], "permissionStatus" | "register">;
  /** Sends the registration for the signed-in device. It does nothing when signed out. */
  send(registration: PushRegistration): Promise<void>;
}

/**
 * Keeps the server's push token for this device current. It registers when the
 * permission is granted, which the person may have done in the system settings
 * and not in the app, so callers run `sync()` when the app comes to the front.
 */
export class PushSync {
  readonly #options: PushSyncOptions;
  #sent: string | undefined;
  #running: Promise<void> | undefined;

  constructor(options: PushSyncOptions) {
    this.#options = options;
  }

  /** Registers when granted. Errors stay here: the next sync tries again. */
  sync(): Promise<void> {
    this.#running ??= this.#run().finally(() => (this.#running = undefined));
    return this.#running;
  }

  /** A registration the shell made (a prompt, or a token refresh). */
  async submit(registration: PushRegistration): Promise<void> {
    const key = JSON.stringify(registration);
    if (key === this.#sent) return;
    try {
      await this.#options.send(registration);
      this.#sent = key;
    } catch {
      // Not sent: the next sync sends it again.
    }
  }

  /** Forget what was sent, for a new session: the server has no token for it yet. */
  reset(): void {
    this.#sent = undefined;
  }

  async #run(): Promise<void> {
    try {
      const { authorization } = await this.#options.push.permissionStatus();
      if (authorization !== "granted") return;
      await this.submit(await this.#options.push.register());
    } catch {
      // No token yet.
    }
  }
}

interface Listens {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * Calls `run` when the app comes to the front again (from the system settings,
 * say). A web view gives some of these events and not others, so all count.
 */
export function onForeground(
  env: { window: Listens; document: Listens & { visibilityState: string } },
  run: () => void,
): () => void {
  const back = () => {
    if (env.document.visibilityState === "visible") run();
  };
  env.document.addEventListener("visibilitychange", back);
  env.window.addEventListener("focus", back);
  env.window.addEventListener("pageshow", back);
  return () => {
    env.document.removeEventListener("visibilitychange", back);
    env.window.removeEventListener("focus", back);
    env.window.removeEventListener("pageshow", back);
  };
}
