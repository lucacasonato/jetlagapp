// Signing in and out across the tabs of one browser (web only). The session
// is an HttpOnly cookie that every tab of the origin shares, but each tab keeps
// its access token in memory, so a tab does not know when another one signed
// in or out. A tab says so on a `BroadcastChannel`, or through a `storage`
// event where there is none. The message carries no tokens: a tab told of a
// sign-in trades the cookie for its own session through the same single
// flight as every refresh (`auth.restore`).
//
// - A sign-in elsewhere moves a tab waiting on the code screen on, as if the
//   code had been typed (`waitForSignInElsewhere`).
// - A sign-out elsewhere, or a session the server ended, takes every signed-in
//   tab to Welcome.
//
// The shells have one web view, so they get `quietChannel` and nothing moves.
import type { AuthState } from "@jetlag/client";
import type { Arrival, Method } from "./sign-in.ts";

export type TabEvent =
  | {
    kind: "signed_in";
    /** What the sign-in answered, so the next screen is the same. */
    method: Method;
    isNewUser: boolean;
    hasPasskey: boolean;
  }
  | { kind: "signed_out" };

export interface TabChannel {
  post(event: TabEvent): void;
  /** Called with what other tabs post. Returns the unsubscribe. */
  listen(listener: (event: TabEvent) => void): () => void;
}

const NAME = "jl.auth";
/** The `localStorage` key of the fallback. Only its changes matter. */
export const STORAGE_KEY = "jl.auth.event";

type Store = Pick<Storage, "setItem" | "removeItem">;

type Listening = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/** A `BroadcastChannel`. */
type ChannelLike = Listening & { postMessage(message: unknown): void };

export interface ChannelEnv {
  /** `globalThis.BroadcastChannel`, when the browser has one. */
  broadcast?: ((name: string) => ChannelLike) | undefined;
  /** `localStorage`, for the fallback. */
  storage?: Store | undefined;
  window: Listening;
}

const METHODS: ReadonlySet<string> = new Set<Method>([
  "email",
  "passkey",
  "apple",
  "google",
]);

/** Nothing is sent and nothing arrives: the shells, or no way to talk. */
export const quietChannel: TabChannel = {
  post: () => {},
  listen: () => () => {},
};

/** A message from another tab, or `undefined` for anything else. */
export function parseEvent(value: unknown): TabEvent | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const event = value as Record<string, unknown>;
  if (event["kind"] === "signed_out") return { kind: "signed_out" };
  if (event["kind"] === "signed_in") {
    const method = event["method"];
    return {
      kind: "signed_in",
      method: typeof method === "string" && METHODS.has(method)
        ? method as Method
        : "email",
      isNewUser: event["isNewUser"] === true,
      hasPasskey: event["hasPasskey"] === true,
    };
  }
  return undefined;
}

/** The `BroadcastChannel` of the origin, else the `storage` event. */
export function tabChannel(env: ChannelEnv): TabChannel {
  if (env.broadcast !== undefined) {
    let channel: ChannelLike | undefined;
    try {
      channel = env.broadcast(NAME);
    } catch {
      // Some private modes refuse it: fall back to storage.
    }
    if (channel !== undefined) return broadcastChannel(channel);
  }
  if (env.storage !== undefined) return storageChannel(env.storage, env.window);
  return quietChannel;
}

function broadcastChannel(channel: ChannelLike): TabChannel {
  return {
    post: (event) => {
      try {
        channel.postMessage(event);
      } catch {
        // A closed channel: nobody is told, and a focus check still catches it.
      }
    },
    listen: (listener) => {
      const onMessage = (message: Event) => {
        const event = parseEvent((message as MessageEvent).data);
        if (event !== undefined) listener(event);
      };
      channel.addEventListener("message", onMessage);
      return () => channel.removeEventListener("message", onMessage);
    },
  };
}

function storageChannel(storage: Store, window: Listening): TabChannel {
  let sent = 0;
  return {
    post: (event) => {
      try {
        // The value must change for the other tabs to hear it, and is removed
        // right away so nothing stays behind.
        sent += 1;
        storage.setItem(
          STORAGE_KEY,
          JSON.stringify({ ...event, n: `${Date.now()}-${sent}` }),
        );
        storage.removeItem(STORAGE_KEY);
      } catch {
        // Blocked storage: the other tabs are not told.
      }
    },
    listen: (listener) => {
      const onStorage = (event: Event) => {
        const change = event as StorageEvent;
        if (change.key !== STORAGE_KEY || change.newValue === null) return;
        let value: unknown;
        try {
          value = JSON.parse(change.newValue);
        } catch {
          return;
        }
        const heard = parseEvent(value);
        if (heard !== undefined) listener(heard);
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}

type Auth = {
  state(): Promise<AuthState>;
  onChange(listener: (state: AuthState) => void): () => void;
  /** Forgets the session in this tab, without a server call. */
  end(): Promise<void>;
  restore(signal?: AbortSignal): Promise<boolean>;
};

export interface TabSyncDeps {
  channel: TabChannel;
  auth: Auth;
  /** A full page load to Welcome, so nothing of the account stays in memory. */
  leave: (path: string) => void;
}

/**
 * Tells the other tabs about this one's sign-ins and sign-outs, and follows
 * theirs: a sign-out elsewhere takes this tab to Welcome if it was signed in.
 */
export class TabSync {
  readonly #d: TabSyncDeps;
  readonly #signedIn = new Set<
    (event: TabEvent & { kind: "signed_in" }) => void
  >();
  /** Set while this tab ends its session because another one did. */
  #following = false;

  constructor(deps: TabSyncDeps) {
    this.#d = deps;
    deps.channel.listen((event) => void this.#heard(event));
    // Every way out (Sign out, the name step's way back, a refused refresh)
    // ends in `auth.end`, so the change is where it is told.
    deps.auth.onChange((state) => {
      if (state.kind === "signed_out" && !this.#following) {
        deps.channel.post({ kind: "signed_out" });
      }
    });
  }

  /** This tab signed in: the others may take the session from the cookie. */
  signedIn(arrival: Arrival): void {
    this.#d.channel.post({
      kind: "signed_in",
      method: arrival.method,
      isNewUser: arrival.isNewUser,
      hasPasskey: arrival.hasPasskey,
    });
  }

  /** Called when another tab signs in. Returns the unsubscribe. */
  onSignedIn(
    listener: (event: TabEvent & { kind: "signed_in" }) => void,
  ): () => void {
    this.#signedIn.add(listener);
    return () => this.#signedIn.delete(listener);
  }

  async #heard(event: TabEvent): Promise<void> {
    if (event.kind === "signed_in") {
      for (const listener of [...this.#signedIn]) listener(event);
      return;
    }
    if ((await this.#d.auth.state()).kind !== "signed_in") return;
    this.#following = true;
    try {
      // The other tab told the server already; the cookie is gone.
      await this.#d.auth.end();
    } finally {
      this.#following = false;
    }
    this.#d.leave("/welcome");
  }
}

export interface WaitDeps {
  sync: Pick<TabSync, "onSignedIn">;
  auth: Pick<Auth, "restore" | "state">;
  /**
   * Whether the code this screen waits for is gone from the shared storage: a
   * sign-in in any tab clears it, so a check on focus can skip the request.
   */
  pendingGone: () => boolean;
  /** The account step of a sign-in that was not heard about (focus checks). */
  profileStepPending: () => boolean;
  /** The page's `window` and `document`, for focus and visibility. */
  window: Pick<Window, "addEventListener" | "removeEventListener">;
  document: Pick<Document, "addEventListener" | "removeEventListener"> & {
    readonly visibilityState: DocumentVisibilityState;
  };
  /** Goes on as a typed code would. Called at most once. */
  arrive: (arrival: Arrival) => void;
}

/**
 * The code screen waits for a sign-in in another tab (the magic link opened
 * from the mail app): on the broadcast, and on focus or a return to the tab
 * for browsers that cannot be told. Returns the stop.
 */
export function waitForSignInElsewhere(d: WaitDeps): () => void {
  let stopped = false;
  let checking = false;
  /** What a broadcast said; a focus check has only the shared storage. */
  let heard: Arrival | undefined;
  /** A broadcast came while a check ran: one more after it. */
  let again = false;

  const check = async (): Promise<void> => {
    if (checking) {
      again = true;
      return;
    }
    checking = true;
    try {
      do {
        again = false;
        await d.auth.restore();
        if (stopped) return;
        if ((await d.auth.state()).kind === "signed_in") {
          stop();
          d.arrive(
            heard ?? {
              method: "email",
              isNewUser: d.profileStepPending(),
              hasPasskey: false,
            },
          );
          return;
        }
      } while (again && !stopped);
    } finally {
      checking = false;
    }
  };

  const onFocus = () => {
    if (!stopped && d.pendingGone()) void check();
  };
  const onVisibility = () => {
    if (d.document.visibilityState === "visible") onFocus();
  };

  const unlisten = d.sync.onSignedIn((event) => {
    if (stopped) return;
    heard = {
      method: event.method,
      isNewUser: event.isNewUser,
      hasPasskey: event.hasPasskey,
    };
    void check();
  });
  d.window.addEventListener("focus", onFocus);
  d.document.addEventListener("visibilitychange", onVisibility);

  function stop(): void {
    if (stopped) return;
    stopped = true;
    unlisten();
    d.window.removeEventListener("focus", onFocus);
    d.document.removeEventListener("visibilitychange", onVisibility);
  }
  return stop;
}
