// What the browser build adds to the bridge and the app around the service
// worker (CLI-05): push events from taps, offline packs in OPFS, and the
// updater that registers the worker and swaps builds. A shell (iOS, Android)
// has its own implementations and never loads any of this.
import type { BridgeModule } from "@jetlag/bridge";
import { createWebPacksModule } from "../packs/module.ts";
import type { StorageLike } from "../packs/store.ts";
import {
  type ContainerLike,
  createPushEventsModule,
  type PageEvent,
  ShellUpdater,
} from "./service-worker.ts";

/** Where `vite build` writes the worker (`src/service-worker.ts`). */
export const WORKER_URL = "/service-worker.js";

export interface WebShell {
  /** Add to `createWebBridge({ modules })`. */
  modules: BridgeModule[];
  /** Absent where the browser has no service worker or this is a dev server. */
  updater: ShellUpdater | undefined;
}

export interface WebShellEnv {
  navigator: {
    serviceWorker?: ContainerLike;
    storage?: StorageLike;
  };
  document: {
    readonly visibilityState: string;
    addEventListener(type: "visibilitychange", listener: () => void): void;
  };
  window: { addEventListener(type: "online", listener: () => void): void };
  location: {
    readonly origin: string;
    readonly pathname: string;
    reload(): void;
  };
  fetch: typeof fetch;
  crypto: {
    subtle: {
      digest(algorithm: "SHA-256", data: ArrayBuffer): Promise<ArrayBuffer>;
    };
  };
  now(): number;
  setInterval(callback: () => void, ms: number): unknown;
  /** A production build. A dev server has no worker file. */
  production: boolean;
}

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join(
    "",
  );

/**
 * A new build is applied on its own only outside a game. In a game it waits for
 * the next cold start. TODO(SCR-18): also hold it back while an answer
 * deadline is running, a sheet has unsent input or the outbox has items, and
 * show "Update ready" in Profile (03 §9.10).
 */
export const outsideGame = (pathname: string): boolean =>
  !pathname.startsWith("/games/");

export function createWebShell(env: WebShellEnv): WebShell {
  const container = env.navigator.serviceWorker;
  if (container === undefined) return { modules: [], updater: undefined };

  const updater = new ShellUpdater({
    container,
    onPageEvent(listener: (event: PageEvent) => void) {
      env.document.addEventListener("visibilitychange", () => {
        listener(
          env.document.visibilityState === "visible" ? "visible" : "hidden",
        );
      });
      env.window.addEventListener("online", () => listener("online"));
    },
    every: (callback, ms) => void env.setInterval(callback, ms),
    now: env.now,
    reload: () => env.location.reload(),
    canApply: () => outsideGame(env.location.pathname),
  });

  const modules: BridgeModule[] = [createPushEventsModule(container)];
  const storage = env.navigator.storage;
  if (storage?.getDirectory !== undefined) {
    modules.push(
      createWebPacksModule({
        storage,
        fetch: (url, init) => env.fetch(url, init),
        sha256: async (data) =>
          hex(await env.crypto.subtle.digest("SHA-256", data)),
        now: () => Temporal.Now.instant(),
        origin: env.location.origin,
        controlled: () => updater.controlled(),
      }).module,
    );
  }
  if (env.production) void updater.start(WORKER_URL);
  return { modules, updater };
}
