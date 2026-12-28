// Signing in and out across tabs: the broadcast, its storage fallback, and
// what a tab does with what it hears.
import type { AuthState } from "@jetlag/client";
import { describe, expect, it, vi } from "vitest";
import type { Arrival } from "./sign-in.ts";
import {
  parseEvent,
  quietChannel,
  STORAGE_KEY,
  type TabChannel,
  tabChannel,
  type TabEvent,
  TabSync,
  waitForSignInElsewhere,
} from "./tab-sync.ts";

/** A `BroadcastChannel` per name, shared by the instances of one "browser". */
function broadcasts() {
  const open = new Map<string, Set<FakeChannel>>();
  class FakeChannel extends EventTarget {
    readonly name: string;
    constructor(name: string) {
      super();
      this.name = name;
      const peers = open.get(name) ?? new Set();
      peers.add(this);
      open.set(name, peers);
    }
    postMessage(data: unknown): void {
      // Structured clone, and never to the sender.
      const copy = structuredClone(data);
      for (const peer of open.get(this.name) ?? []) {
        if (peer !== this) {
          peer.dispatchEvent(new MessageEvent("message", { data: copy }));
        }
      }
    }
  }
  return (name: string) => new FakeChannel(name);
}

/** `localStorage` and `storage` events shared by several windows. */
function storageBrowser() {
  const values = new Map<string, string>();
  const windows: EventTarget[] = [];
  const tab = () => {
    const window = new EventTarget();
    windows.push(window);
    const storage = {
      setItem(key: string, value: string) {
        values.set(key, value);
        notify(window, key, value);
      },
      removeItem(key: string) {
        values.delete(key);
        notify(window, key, null);
      },
    };
    return { window, storage };
  };
  function notify(from: EventTarget, key: string, newValue: string | null) {
    for (const window of windows) {
      if (window === from) continue;
      const event = new Event("storage") as StorageEvent;
      Object.assign(event, { key, newValue });
      window.dispatchEvent(event);
    }
  }
  return { values, tab };
}

function collect(channel: TabChannel): TabEvent[] {
  const heard: TabEvent[] = [];
  channel.listen((event) => heard.push(event));
  return heard;
}

const signedInEvent: TabEvent = {
  kind: "signed_in",
  method: "email",
  isNewUser: true,
  hasPasskey: false,
};

describe("the channel", () => {
  it("tells the other tabs over BroadcastChannel, not the sender", () => {
    const broadcast = broadcasts();
    const window = new EventTarget();
    const a = tabChannel({ broadcast, window });
    const b = tabChannel({ broadcast, window });
    const toA = collect(a);
    const toB = collect(b);
    a.post(signedInEvent);
    expect(toB).toEqual([signedInEvent]);
    expect(toA).toEqual([]);
  });

  it("falls back to storage events, and leaves nothing behind", () => {
    const browser = storageBrowser();
    const one = browser.tab();
    const two = browser.tab();
    const a = tabChannel({ broadcast: undefined, ...one });
    const b = tabChannel({ broadcast: undefined, ...two });
    const toA = collect(a);
    const toB = collect(b);
    a.post({ kind: "signed_out" });
    a.post({ kind: "signed_out" });
    expect(toB).toEqual([{ kind: "signed_out" }, { kind: "signed_out" }]);
    expect(toA).toEqual([]);
    expect(browser.values.has(STORAGE_KEY)).toBe(false);
  });

  it("falls back to storage when BroadcastChannel throws", () => {
    const browser = storageBrowser();
    const throwing = () => {
      throw new Error("SecurityError");
    };
    const a = tabChannel({ broadcast: throwing, ...browser.tab() });
    const toB = collect(tabChannel({ broadcast: throwing, ...browser.tab() }));
    a.post(signedInEvent);
    expect(toB).toEqual([signedInEvent]);
  });

  it("ignores other keys and other messages, and carries no tokens", () => {
    const browser = storageBrowser();
    const one = browser.tab();
    const toB = collect(tabChannel({ broadcast: undefined, ...browser.tab() }));
    one.storage.setItem("jl.other", JSON.stringify({ kind: "signed_out" }));
    one.storage.setItem(STORAGE_KEY, "not json");
    one.storage.setItem(STORAGE_KEY, JSON.stringify({ kind: "nope" }));
    expect(toB).toEqual([]);
    expect(parseEvent({
      kind: "signed_in",
      method: "apple",
      isNewUser: true,
      accessToken: "secret",
    })).toEqual({
      kind: "signed_in",
      method: "apple",
      isNewUser: true,
      hasPasskey: false,
    });
    expect(parseEvent({ kind: "signed_in", method: "x" })).toMatchObject({
      method: "email",
    });
  });

  it("is quiet without either", () => {
    const window = new EventTarget();
    const channel = tabChannel({ broadcast: undefined, window });
    expect(channel).toBe(quietChannel);
    expect(() => channel.post({ kind: "signed_out" })).not.toThrow();
  });
});

/** An auth session that is a state and its listeners. */
function fakeAuth(initial: AuthState["kind"] = "signed_out") {
  let state: AuthState = initial === "signed_in"
    ? { kind: "signed_in", userId: "u1", deviceId: "d1" }
    : { kind: "signed_out" };
  const listeners = new Set<(state: AuthState) => void>();
  let cookie = false;
  const set = (next: AuthState) => {
    const changed = next.kind !== state.kind;
    state = next;
    if (changed) { for (const listener of [...listeners]) listener(next); }
  };
  return {
    setCookie: (value: boolean) => (cookie = value),
    state: () => Promise.resolve(state),
    onChange(listener: (state: AuthState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    end: vi.fn(() => {
      set({ kind: "signed_out" });
      return Promise.resolve();
    }),
    restore: vi.fn(() => {
      if (state.kind === "signed_out" && cookie) {
        set({ kind: "signed_in", userId: "u1", deviceId: "d1" });
      }
      return Promise.resolve(false);
    }),
    signOut: () => {
      cookie = false;
      set({ kind: "signed_out" });
    },
  };
}

function twoTabs(aState: "signed_in" | "signed_out" = "signed_in") {
  const broadcast = broadcasts();
  const window = new EventTarget();
  const make = (state: "signed_in" | "signed_out") => {
    const auth = fakeAuth(state);
    const leave = vi.fn();
    const sync = new TabSync({
      channel: tabChannel({ broadcast, window }),
      auth,
      leave,
    });
    return { auth, leave, sync };
  };
  return { a: make(aState), b: make("signed_in") };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TabSync", () => {
  it("a sign-out in one tab ends the session in the other and goes to Welcome", async () => {
    const { a, b } = twoTabs();
    b.auth.signOut();
    await tick();
    expect(a.auth.end).toHaveBeenCalledOnce();
    expect(a.leave).toHaveBeenCalledWith("/welcome");
    // The tab that followed does not tell again, and the first stays put.
    expect(b.leave).not.toHaveBeenCalled();
  });

  it("a signed-out tab ignores a sign-out elsewhere", async () => {
    const { a, b } = twoTabs("signed_out");
    b.auth.signOut();
    await tick();
    expect(a.auth.end).not.toHaveBeenCalled();
    expect(a.leave).not.toHaveBeenCalled();
  });

  it("a sign-in is passed to the listeners of the other tab", async () => {
    const { a, b } = twoTabs("signed_out");
    const heard: TabEvent[] = [];
    const stop = a.sync.onSignedIn((event) => heard.push(event));
    b.sync.signedIn({ method: "google", isNewUser: false, hasPasskey: true });
    await tick();
    expect(heard).toEqual([{
      kind: "signed_in",
      method: "google",
      isNewUser: false,
      hasPasskey: true,
    }]);
    stop();
    b.sync.signedIn({ method: "email", isNewUser: false, hasPasskey: false });
    await tick();
    expect(heard).toHaveLength(1);
  });
});

/** The code screen of tab A, with tab B beside it. */
function codeScreen() {
  const { a, b } = twoTabs("signed_out");
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
  });
  const shared = { pending: true, profile: false };
  const arrive = vi.fn<(arrival: Arrival) => void>();
  const stop = waitForSignInElsewhere({
    sync: a.sync,
    auth: a.auth,
    pendingGone: () => !shared.pending,
    profileStepPending: () => shared.profile,
    window: window as unknown as Window,
    document: document as unknown as Document,
    arrive,
  });
  /** Tab B verifies: the cookie is set and the pending code is cleared. */
  const signInB = (arrival?: Arrival) => {
    a.auth.setCookie(true);
    shared.pending = false;
    if (arrival !== undefined) b.sync.signedIn(arrival);
  };
  return { a, b, window, document, shared, arrive, stop, signInB };
}

describe("waitForSignInElsewhere", () => {
  it("restores from the cookie and goes on as the other tab's sign-in says", async () => {
    const screen = codeScreen();
    screen.signInB({ method: "email", isNewUser: true, hasPasskey: false });
    await tick();
    expect(screen.a.auth.restore).toHaveBeenCalledOnce();
    expect(screen.arrive).toHaveBeenCalledExactlyOnceWith({
      method: "email",
      isNewUser: true,
      hasPasskey: false,
    });
    // Done: later events change nothing.
    screen.b.sync.signedIn({
      method: "email",
      isNewUser: false,
      hasPasskey: false,
    });
    screen.window.dispatchEvent(new Event("focus"));
    await tick();
    expect(screen.arrive).toHaveBeenCalledOnce();
  });

  it("stays when the broadcast came but there is no cookie", async () => {
    const screen = codeScreen();
    screen.b.sync.signedIn({
      method: "email",
      isNewUser: false,
      hasPasskey: false,
    });
    await tick();
    expect(screen.a.auth.restore).toHaveBeenCalledOnce();
    expect(screen.arrive).not.toHaveBeenCalled();
  });

  it("checks on focus only when the code is gone from storage", async () => {
    const screen = codeScreen();
    screen.window.dispatchEvent(new Event("focus"));
    await tick();
    expect(screen.a.auth.restore).not.toHaveBeenCalled();

    // Signed in elsewhere, and nothing was heard (no channel).
    screen.signInB();
    screen.shared.profile = true;
    screen.window.dispatchEvent(new Event("focus"));
    await tick();
    expect(screen.arrive).toHaveBeenCalledExactlyOnceWith({
      method: "email",
      isNewUser: true,
      hasPasskey: false,
    });
  });

  it("checks when the tab becomes visible again", async () => {
    const screen = codeScreen();
    screen.signInB();
    screen.document.visibilityState = "hidden";
    screen.document.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(screen.a.auth.restore).not.toHaveBeenCalled();
    screen.document.visibilityState = "visible";
    screen.document.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(screen.arrive).toHaveBeenCalledExactlyOnceWith({
      method: "email",
      isNewUser: false,
      hasPasskey: false,
    });
  });

  it("does nothing after the screen closes", async () => {
    const screen = codeScreen();
    screen.stop();
    screen.signInB({ method: "email", isNewUser: false, hasPasskey: false });
    screen.window.dispatchEvent(new Event("focus"));
    await tick();
    expect(screen.a.auth.restore).not.toHaveBeenCalled();
    expect(screen.arrive).not.toHaveBeenCalled();
  });
});
