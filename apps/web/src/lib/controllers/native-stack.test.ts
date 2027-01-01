import type { JetlagBridge, NavStackEntry } from "@jetlag/bridge";
import { describe, expect, test } from "vitest";
import { type Focusable, FocusGate } from "./focus-gate.ts";
import { matchScreen, NativeStack, type ScreenMeta } from "./native-stack.ts";

type Listener = (payload: never) => void;

/** A fake shell: records calls and lets a test fire events. */
function fakeShell() {
  const calls: string[] = [];
  const resets: NavStackEntry[][] = [];
  const listeners = new Map<string, Listener>();
  const describe = (e: NavStackEntry) => e.route;
  const navstack = {
    addListener(event: string, cb: Listener) {
      listeners.set(event, cb);
      return { remove: () => listeners.delete(event) };
    },
    cover: () => (calls.push("cover"), Promise.resolve()),
    uncover: () => void calls.push("uncover"),
    push: (
      e: NavStackEntry,
    ) => (calls.push(`push ${describe(e)}`), Promise.resolve()),
    replace: (
      e: NavStackEntry,
    ) => (calls.push(`replace ${describe(e)}`), Promise.resolve()),
    reset: (es: NavStackEntry[]) => (
      calls.push(`reset ${es.map(describe).join(" ")}`),
        resets.push(es),
        Promise.resolve()
    ),
    capture: (i: number) => (calls.push(`capture ${i}`), Promise.resolve()),
    freeze: () => (calls.push("freeze"), Promise.resolve()),
    thaw: () => void calls.push("thaw"),
    pop: (n: number) => (calls.push(`pop ${n}`), Promise.resolve()),
    update: (e: NavStackEntry) =>
      void calls.push(
        `update ${e.route} ${e.title} ${e.barHidden ? "hidden" : "bar"}`,
      ),
    setBackGuarded: (g: boolean) => void calls.push(`guarded ${g}`),
  };
  const bridge = { navstack } as unknown as JetlagBridge;
  const fire = (event: string, payload: unknown) =>
    (listeners.get(event) as ((p: unknown) => void) | undefined)?.(payload);
  return { calls, resets, bridge, fire };
}

function setup() {
  const shell = fakeShell();
  let index = 1;
  const went: string[] = [];
  const proto = { focus(this: Focusable) {} };
  const gate = new FocusGate(proto);
  let wanted: ((w: boolean) => void) | undefined;
  let backs = 0;
  const stack = new NativeStack({
    bridge: shell.bridge,
    focus: gate,
    replace: (path) => (went.push(`replace ${path}`), Promise.resolve()),
    go: (delta) => went.push(`go ${delta}`),
    skipNextBack: () => went.push("skip"),
    painted: () => Promise.resolve(),
    historyIndex: () => index,
    handleBack: () => (backs += 1, "handled"),
    subscribeBackWanted: (listener) => {
      wanted = listener;
      return () => {};
    },
  });
  // A screen says what its bar shows for the route it draws: by default the
  // route of the last target made, the one a test is moving to.
  let drawn = "/";
  const meta = (title: string, extra: Partial<ScreenMeta> = {}) =>
    stack.setScreen(
      { route: drawn, title, barHidden: false, trailing: [], ...extra },
      (ref) => ref.key,
    );
  const target = (path: string, routeId: string) => {
    drawn = path;
    return {
      url: new URL(path, "https://app.test"),
      route: { id: routeId },
    };
  };
  return {
    shell,
    stack,
    gate,
    went,
    meta,
    target,
    setIndex: (i: number) => (index = i),
    guard: (w: boolean) => wanted?.(w),
    backs: () => backs,
  };
}

describe("NativeStack", () => {
  test("a link covers, renders, then pushes", async () => {
    const t = setup();
    const from = t.target("/sign-in", "/(plain)/sign-in");
    const to = t.target("/sign-in/email", "/(plain)/sign-in/email");
    t.meta("Sign in");
    t.stack.beforeNavigate({ type: "link", from, to });
    t.setIndex(2);
    t.meta("Your email");
    await t.stack.afterNavigate({ type: "link", from, to });
    expect(t.shell.calls).toEqual(["cover", "push /sign-in/email"]);
  });

  test("focus is held while the web view moves, then made", async () => {
    const t = setup();
    const from = t.target("/sign-in", "/(plain)/sign-in");
    const to = t.target("/sign-in/email", "/(plain)/sign-in/email");
    t.stack.beforeNavigate({ type: "link", from, to });
    expect(t.gate.closed).toBe(true);
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "link", from, to });
    expect(t.gate.closed).toBe(false);
  });

  test("a goto that replaces the entry replaces the screen", async () => {
    const t = setup();
    const from = t.target("/rooms/a", "/(app)/rooms/[roomId]");
    const to = t.target("/rooms/b", "/(app)/rooms/[roomId]");
    t.stack.beforeNavigate({ type: "goto", from, to });
    await t.stack.afterNavigate({ type: "goto", from, to });
    expect(t.shell.calls).toEqual(["cover", "replace /rooms/b"]);
  });

  test("a root screen resets the stack", async () => {
    const t = setup();
    const from = t.target("/rules/hiding", "/(app)/rules/[slug]");
    const to = t.target("/profile", "/(app)/profile");
    t.stack.beforeNavigate({ type: "goto", from, to });
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "goto", from, to });
    expect(t.shell.calls).toEqual(["cover", "reset /profile"]);
  });

  test("a deep link builds its parents and takes a still of each", async () => {
    const t = setup();
    const to = t.target("/rules/hiding", "/(app)/rules/[slug]");
    await t.stack.afterNavigate({ type: "enter", from: null, to });
    expect(t.shell.calls).toEqual([
      "reset /rules /rules/hiding",
      "freeze",
      "update /rules  hidden",
      "capture 0",
      "reset /rules /rules/hiding",
      "thaw",
    ]);
    expect(t.went).toEqual(["replace /rules", "replace /rules/hiding"]);
  });

  test("a native pop goes back in history, then uncovers", async () => {
    const t = setup();
    const a = t.target("/sign-in", "/(plain)/sign-in");
    const b = t.target("/sign-in/email", "/(plain)/sign-in/email");
    await t.stack.afterNavigate({ type: "enter", from: null, to: a });
    t.stack.beforeNavigate({ type: "link", from: a, to: b });
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "link", from: a, to: b });
    t.shell.calls.length = 0;
    t.went.length = 0;
    t.shell.fire("didPop", { route: "/sign-in", count: 1 });
    expect(t.went).toEqual(["skip", "go -1"]);
    expect(t.gate.closed).toBe(true);
    await t.stack.afterNavigate({ type: "popstate", from: b, to: a });
    expect(t.shell.calls.at(-1)).toBe("uncover");
    expect(t.gate.closed).toBe(false);
  });

  test("a pop below a deep link replaces the entry", async () => {
    const t = setup();
    const to = t.target("/rules/hiding", "/(app)/rules/[slug]");
    await t.stack.afterNavigate({ type: "enter", from: null, to });
    t.went.length = 0;
    t.shell.fire("didPop", { route: "/rules", count: 1 });
    await Promise.resolve();
    expect(t.went).toEqual(["replace /rules"]);
  });

  test("a game tab is a root: switching tabs resets the stack", async () => {
    const t = setup();
    const map = t.target("/games/g1", "/games/[gameId]");
    const feed = t.target("/games/g1/feed", "/games/[gameId]/feed/[[channel]]");
    await t.stack.afterNavigate({ type: "enter", from: null, to: map });
    t.shell.calls.length = 0;
    t.stack.beforeNavigate({ type: "goto", from: map, to: feed });
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "goto", from: map, to: feed });
    expect(t.shell.calls).toEqual(["cover", "reset /games/g1/feed"]);
  });

  // The game shell draws a spinner until the game has loaded: no screen says
  // what its bar shows yet, and the lobby before it must not answer for it. A
  // bar left over from the lobby puts the native bar (and its height, in the
  // web view's top inset) over the role banner, which pads for the inset again.
  test("a root screen that is not drawn yet has no bar, not the lobby's", async () => {
    const t = setup();
    const lobby = t.target("/rooms/r1", "/(app)/rooms/[roomId]");
    const game = t.target("/games/r1", "/games/[gameId]");
    t.meta("Weekend game", { route: "/rooms/r1" });
    t.stack.beforeNavigate({ type: "goto", from: lobby, to: game });
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "goto", from: lobby, to: game });
    expect(t.shell.resets.at(-1)).toMatchObject([
      { route: "/games/r1", barHidden: true },
    ]);
  });

  test("the game's map then draws itself over the placeholder", async () => {
    const t = setup();
    const lobby = t.target("/rooms/r1", "/(app)/rooms/[roomId]");
    const game = t.target("/games/r1", "/games/[gameId]");
    t.meta("Weekend game", { route: "/rooms/r1" });
    t.stack.beforeNavigate({ type: "goto", from: lobby, to: game });
    t.setIndex(2);
    await t.stack.afterNavigate({ type: "goto", from: lobby, to: game });
    t.shell.calls.length = 0;
    t.meta("Map", { route: "/games/r1", barHidden: true });
    expect(t.shell.calls).toEqual(["update /games/r1 Map hidden"]);
  });

  test("a screen that mounts before the shell has entered it does not move the one on top", async () => {
    const t = setup();
    const lobby = t.target("/rooms/r1", "/(app)/rooms/[roomId]");
    const game = t.target("/games/r1", "/games/[gameId]");
    await t.stack.afterNavigate({ type: "enter", from: null, to: lobby });
    t.meta("Weekend game", { route: "/rooms/r1" });
    t.shell.calls.length = 0;
    t.stack.beforeNavigate({ type: "goto", from: lobby, to: game });
    t.setIndex(2);
    const entering = t.stack.afterNavigate({
      type: "goto",
      from: lobby,
      to: game,
    });
    // The map is drawn while the router waits for the paint.
    t.meta("Map", { route: "/games/r1", barHidden: true });
    await entering;
    expect(t.shell.calls.filter((c) => c.startsWith("update"))).toEqual([]);
    expect(t.shell.resets.at(-1)).toMatchObject([
      { route: "/games/r1", title: "Map", barHidden: true },
    ]);
  });

  test("the page's back guard reaches the shell, and its requests the chain", () => {
    const t = setup();
    t.guard(true);
    expect(t.shell.calls).toContain("guarded true");
    t.shell.fire("backRequested", {});
    expect(t.backs()).toBe(1);
  });

  test("bar buttons reach their action", () => {
    const t = setup();
    let pressed = 0;
    t.meta("Outbox", {
      trailing: [{
        id: "retry",
        icon: "feed.retry",
        label: "Retry",
        onPress: () => (pressed += 1),
      }],
    });
    t.shell.fire("barItem", { id: "retry" });
    expect(pressed).toBe(1);
  });

  test("an in-page back pops natively only with a screen below", async () => {
    const t = setup();
    expect(t.stack.pop()).toBe(false);
    const to = t.target("/rules/hiding", "/(app)/rules/[slug]");
    await t.stack.afterNavigate({ type: "enter", from: null, to });
    expect(t.stack.pop()).toBe(true);
    expect(t.shell.calls.at(-1)).toBe("pop 1");
  });
});

describe("screen matching", () => {
  test("paths find their screen and parameters", () => {
    expect(matchScreen("/rules/hiding")?.screen.id).toBe("ruleArticle");
    expect(matchScreen("/rules/hiding")?.params).toEqual({ slug: "hiding" });
    expect(matchScreen("/nowhere")).toBeUndefined();
  });
});

describe("FocusGate", () => {
  test("holds calls while closed and makes them in order on open", () => {
    const made: string[] = [];
    const proto = {
      focus(this: Focusable & { name: string }) {
        made.push(this.name);
      },
    };
    const gate = new FocusGate(proto as never);
    const a = Object.assign(Object.create(proto), {
      name: "a",
      isConnected: true,
    });
    const b = Object.assign(Object.create(proto), {
      name: "b",
      isConnected: true,
    });
    const gone = Object.assign(Object.create(proto), {
      name: "gone",
      isConnected: false,
    });
    gate.close();
    a.focus();
    b.focus();
    expect(made).toEqual([]);
    gate.open();
    expect(made).toEqual(["a", "b"]);
    gate.close();
    gone.focus();
    gate.open();
    expect(made).toEqual(["a", "b"]);
    a.focus();
    expect(made).toEqual(["a", "b", "a"]);
    gate.dispose();
  });
});
