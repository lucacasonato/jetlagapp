// The page's side of the service worker (CLI-05): registers it, looks for a new
// build, and swaps builds at a safe moment. The worker never takes over by
// itself: a new build waits (the page and its files stay one build) until
// `canApply` allows it, or until every tab is closed, which the browser also
// treats as a safe moment. A tab left open is checked again in the background,
// so the shell is never stale for good.
import type { BridgeModule, Handle } from "@jetlag/bridge";
import { PushReceived, PushTap } from "@jetlag/bridge";
import {
  type FromWorker,
  isFromWorker,
  type ToWorker,
} from "../../worker/messages.ts";

export type ShellState =
  /** No service worker here (an old browser, a shell, a dev server). */
  | "unsupported"
  | "starting"
  /** The worker has the shell cached and runs it. */
  | "ready"
  /** A newer build is installed and waits. */
  | "update-ready";

export interface WorkerLike {
  readonly state: string;
  postMessage(message: ToWorker): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

export interface RegistrationLike {
  readonly installing: WorkerLike | null;
  readonly waiting: WorkerLike | null;
  readonly active: WorkerLike | null;
  update(): Promise<unknown>;
  addEventListener(type: "updatefound", listener: () => void): void;
}

export interface ContainerLike {
  readonly controller: unknown;
  register(
    url: string,
    options: { scope: string; updateViaCache: "none" },
  ): Promise<RegistrationLike>;
  addEventListener(
    type: "controllerchange" | "message",
    listener: (event: { data?: unknown }) => void,
  ): void;
  removeEventListener(
    type: "controllerchange" | "message",
    listener: (event: { data?: unknown }) => void,
  ): void;
}

export type PageEvent = "visible" | "hidden" | "online";

export interface ShellUpdaterOptions {
  container: ContainerLike;
  /** Calls back when the page is shown, hidden or the network is back. */
  onPageEvent(listener: (event: PageEvent) => void): void;
  /** Runs `callback` every `ms`. */
  every(callback: () => void, ms: number): void;
  /** Monotonic milliseconds. */
  now(): number;
  reload(): void;
  /**
   * True when swapping builds can't lose anything the person is doing. Asked
   * again at every tick and page event.
   */
  canApply(): boolean;
}

/** How often a page that stays open looks for a newer build. */
export const CHECK_EVERY_MS = 30 * 60_000;
/** A page coming back to the front checks if the last check is older. */
export const CHECK_ON_RETURN_MS = 5 * 60_000;
const TICK_MS = 60_000;

export class ShellUpdater {
  readonly #o: ShellUpdaterOptions;
  #state: ShellState = "unsupported";
  #registration: RegistrationLike | undefined;
  #lastCheck = Number.NEGATIVE_INFINITY;
  #applying = false;
  #info: { version: string; bundleId: string | null } | undefined;
  readonly #listeners = new Set<(state: ShellState) => void>();

  constructor(options: ShellUpdaterOptions) {
    this.#o = options;
  }

  state(): ShellState {
    return this.#state;
  }

  /** The build the worker runs, once it answered. */
  info(): { version: string; bundleId: string | null } | undefined {
    return this.#info;
  }

  /** Whether the worker controls this page, so `/_packs/` reaches it. */
  controlled(): boolean {
    return this.#o.container.controller !== null;
  }

  onChange(listener: (state: ShellState) => void): Handle {
    this.#listeners.add(listener);
    return { remove: () => void this.#listeners.delete(listener) };
  }

  async start(scriptUrl: string): Promise<void> {
    const { container } = this.#o;
    this.#set("starting");
    container.addEventListener("controllerchange", () => {
      // The first install claims the page too. Only a swap we asked for reloads.
      if (this.#applying) this.#o.reload();
    });
    container.addEventListener("message", (event) => {
      const message: unknown = event.data;
      if (isFromWorker(message) && message.type === "jetlag.status") {
        this.#info = { version: message.version, bundleId: message.bundleId };
      }
    });
    try {
      this.#registration = await container.register(scriptUrl, {
        scope: "/",
        updateViaCache: "none",
      });
    } catch {
      this.#set("unsupported");
      return;
    }
    this.#lastCheck = this.#o.now();
    this.#watch(this.#registration);
    this.#o.onPageEvent((event) => {
      if (
        (event === "visible" || event === "online") &&
        this.#o.now() - this.#lastCheck >= CHECK_ON_RETURN_MS
      ) {
        void this.check();
      }
      this.#maybeApply();
    });
    this.#o.every(() => {
      if (this.#o.now() - this.#lastCheck >= CHECK_EVERY_MS) void this.check();
      this.#maybeApply();
    }, TICK_MS);
  }

  /** Asks the server for a newer worker. An error (offline) is not one. */
  async check(): Promise<void> {
    this.#lastCheck = this.#o.now();
    try {
      await this.#registration?.update();
    } catch {
      // Offline or the server is down: the next check tries again.
    }
  }

  /** Swaps to the waiting build. The page reloads when the swap happened. */
  apply(): void {
    const waiting = this.#registration?.waiting;
    if (waiting == null) return;
    this.#applying = true;
    waiting.postMessage({ type: "jetlag.skip-waiting" });
  }

  /** Asks the active worker which build it is. The answer sets `info()`. */
  requestInfo(): void {
    const controller = this.#o.container.controller as WorkerLike | null;
    controller?.postMessage({ type: "jetlag.status" });
  }

  #watch(registration: RegistrationLike): void {
    // `updatefound` also fires for the worker that is already installing when
    // the page starts, so a worker is tracked once.
    const tracked = new WeakSet<WorkerLike>();
    const track = (worker: WorkerLike) => {
      if (tracked.has(worker)) return;
      tracked.add(worker);
      // Decided when the worker is found, not when it finishes installing: one
      // found while another runs is an update, and one found with none is the
      // first, which the browser activates and claims on its own. The page's
      // `controller` is no safe sign: the claim can come before the page hears
      // "installed", and a first install taken for an update reloads the page
      // under the person.
      const update = registration.active !== null;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed") this.#installed(update);
      });
    };
    if (registration.installing) track(registration.installing);
    registration.addEventListener("updatefound", () => {
      if (registration.installing) track(registration.installing);
    });
    if (registration.waiting) this.#installed(registration.active !== null);
    else if (registration.active) this.#set("ready");
  }

  /** A worker finished installing: a first one is ready, an update waits. */
  #installed(update: boolean): void {
    this.#set(update ? "update-ready" : "ready");
    this.#maybeApply();
  }

  #maybeApply(): void {
    if (this.#state === "update-ready" && this.#o.canApply()) this.apply();
  }

  #set(state: ShellState): void {
    if (state === this.#state) return;
    this.#state = state;
    for (const listener of [...this.#listeners]) listener(state);
  }
}

/** The worker's push messages as the bridge's `push.events.v1`. */
export function createPushEventsModule(
  container: Pick<ContainerLike, "addEventListener" | "removeEventListener">,
): BridgeModule {
  const listeners = {
    tap: new Set<(payload: PushTap) => void>(),
    received: new Set<(payload: PushReceived) => void>(),
  };
  const onMessage = (event: { data?: unknown }) => {
    const message: FromWorker | unknown = event.data;
    if (!isFromWorker(message) || message.type !== "jetlag.push") return;
    // A message the schema rejects is dropped: there is nothing to route.
    if (message.event === "tap") {
      const parsed = PushTap.safeParse(message.payload);
      if (parsed.success) {
        for (const l of [...listeners.tap]) l(parsed.data);
      }
    } else {
      const parsed = PushReceived.safeParse(message.payload);
      if (parsed.success) {
        for (const l of [...listeners.received]) l(parsed.data);
      }
    }
  };
  let listening = false;
  const subscribe =
    <T>(set: Set<(payload: T) => void>) =>
    (callback: (payload: T) => void): Handle => {
      const entry = (payload: T) => callback(payload);
      set.add(entry);
      if (!listening) {
        listening = true;
        container.addEventListener("message", onMessage);
      }
      return {
        remove() {
          set.delete(entry);
          if (listening && listeners.tap.size + listeners.received.size === 0) {
            listening = false;
            container.removeEventListener("message", onMessage);
          }
        },
      };
    };
  return {
    capabilities: ["push.events.v1"],
    groups: {},
    events: {
      "push.tap": subscribe(listeners.tap),
      "push.received": subscribe(listeners.received),
    },
  };
}
