import { createWebBridge } from "@jetlag/bridge";
import { expect, test } from "vitest";
import {
  CHECK_EVERY_MS,
  CHECK_ON_RETURN_MS,
  type ContainerLike,
  createPushEventsModule,
  type PageEvent,
  type RegistrationLike,
  ShellUpdater,
  type WorkerLike,
} from "./service-worker.ts";
import { outsideGame } from "./web-shell.ts";

class FakeWorker implements WorkerLike {
  state = "installing";
  readonly posted: unknown[] = [];
  readonly #listeners: (() => void)[] = [];
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  addEventListener(_type: "statechange", listener: () => void): void {
    this.#listeners.push(listener);
  }
  become(state: string): void {
    this.state = state;
    for (const listener of this.#listeners) listener();
  }
}

class FakeRegistration implements RegistrationLike {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updates = 0;
  updateError = false;
  readonly #found: (() => void)[] = [];
  update(): Promise<unknown> {
    this.updates++;
    return this.updateError
      ? Promise.reject(new TypeError("offline"))
      : Promise.resolve();
  }
  addEventListener(_type: "updatefound", listener: () => void): void {
    this.#found.push(listener);
  }
  /** `updatefound` for the worker that is installing already. */
  announce(): void {
    for (const listener of this.#found) listener();
  }
  /** A new worker was found by an update check. */
  found(): FakeWorker {
    this.installing = new FakeWorker();
    for (const listener of this.#found) listener();
    return this.installing;
  }
}

class FakeContainer implements ContainerLike {
  controller: unknown = null;
  readonly registration = new FakeRegistration();
  registered: { url: string; options: unknown }[] = [];
  failToRegister = false;
  readonly #listeners = new Map<string, Set<(e: { data?: unknown }) => void>>();

  register(url: string, options: { scope: string; updateViaCache: "none" }) {
    this.registered.push({ url, options });
    return this.failToRegister
      ? Promise.reject(new Error("blocked"))
      : Promise.resolve(this.registration);
  }
  addEventListener(type: string, listener: (e: { data?: unknown }) => void) {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(listener);
    this.#listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (e: { data?: unknown }) => void) {
    this.#listeners.get(type)?.delete(listener);
  }
  count(type: string): number {
    return this.#listeners.get(type)?.size ?? 0;
  }
  emit(type: string, event: { data?: unknown } = {}): void {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

function setup(canApply = () => true) {
  const container = new FakeContainer();
  let clock = 0;
  let reloads = 0;
  let tick: () => void = () => {};
  let page: (event: PageEvent) => void = () => {};
  const updater = new ShellUpdater({
    container,
    onPageEvent: (listener) => void (page = listener),
    every: (callback) => void (tick = callback),
    now: () => clock,
    reload: () => void reloads++,
    canApply: () => canApply(),
  });
  return {
    container,
    updater,
    registration: container.registration,
    advance: (ms: number) => void (clock += ms),
    tick: () => tick(),
    page: (event: PageEvent) => page(event),
    reloads: () => reloads,
  };
}

test("the worker is registered at the root and never served from the HTTP cache", async () => {
  const t = setup();
  await t.updater.start("/service-worker.js");
  expect(t.container.registered).toEqual([{
    url: "/service-worker.js",
    options: { scope: "/", updateViaCache: "none" },
  }]);
});

test("a first install is ready, not an update, and does not reload", async () => {
  const t = setup();
  await t.updater.start("/service-worker.js");
  expect(t.updater.state()).toBe("starting");
  const worker = t.registration.found();
  worker.become("installed");
  expect(t.updater.state()).toBe("ready");
  // `clients.claim()` fires controllerchange on a first install.
  t.container.controller = {};
  t.container.emit("controllerchange");
  expect(t.reloads()).toBe(0);
  expect(t.updater.controlled()).toBe(true);
});

test("a first install heard after the page was claimed is still not an update", async () => {
  const t = setup();
  // The worker is installing when the page starts, and `updatefound` names it
  // again once the page listens.
  const worker = new FakeWorker();
  t.registration.installing = worker;
  await t.updater.start("/service-worker.js");
  t.registration.announce();
  // The claim came first: the page is controlled when "installed" arrives.
  t.container.controller = {};
  t.registration.active = worker;
  worker.become("installed");
  expect(t.updater.state()).toBe("ready");
  t.container.emit("controllerchange");
  expect(worker.posted).toEqual([]);
  expect(t.reloads()).toBe(0);
  // The next build is an update.
  const next = t.registration.found();
  next.become("installed");
  expect(t.updater.state()).toBe("update-ready");
});

test("a newer build waits until the page allows the swap", async () => {
  let safe = false;
  const t = setup(() => safe);
  t.container.controller = {};
  t.registration.active = new FakeWorker();
  await t.updater.start("/service-worker.js");
  expect(t.updater.state()).toBe("ready");
  const states: string[] = [];
  t.updater.onChange((s) => states.push(s));

  const next = t.registration.found();
  next.become("installed");
  t.registration.waiting = next;
  expect(t.updater.state()).toBe("update-ready");
  expect(next.posted).toEqual([]);

  // Still not safe at the next tick or when the page is hidden.
  t.tick();
  t.page("hidden");
  expect(next.posted).toEqual([]);

  safe = true;
  t.tick();
  expect(next.posted).toEqual([{ type: "jetlag.skip-waiting" }]);
  // The swap happened: the page reloads onto the new build.
  t.container.emit("controllerchange");
  expect(t.reloads()).toBe(1);
  expect(states).toEqual(["update-ready"]);
});

test("a build that was waiting when the page opened is update-ready", async () => {
  const t = setup(() => false);
  t.container.controller = {};
  // A build can only wait behind one that runs.
  t.registration.active = new FakeWorker();
  t.registration.waiting = new FakeWorker();
  await t.updater.start("/service-worker.js");
  expect(t.updater.state()).toBe("update-ready");
  t.updater.apply();
  expect(t.registration.waiting.posted).toEqual([{
    type: "jetlag.skip-waiting",
  }]);
});

test("a page left open looks for a new build, and coming back checks too", async () => {
  const t = setup();
  await t.updater.start("/service-worker.js");
  expect(t.registration.updates).toBe(0);

  t.advance(CHECK_EVERY_MS - 1);
  t.tick();
  expect(t.registration.updates).toBe(0);
  t.advance(1);
  t.tick();
  expect(t.registration.updates).toBe(1);

  // Back to the front soon after a check: no new request.
  t.advance(CHECK_ON_RETURN_MS - 1);
  t.page("visible");
  expect(t.registration.updates).toBe(1);
  t.advance(1);
  t.page("visible");
  expect(t.registration.updates).toBe(2);
  t.advance(CHECK_ON_RETURN_MS);
  t.page("online");
  expect(t.registration.updates).toBe(3);
  t.page("hidden");
  expect(t.registration.updates).toBe(3);
});

test("an update check that fails offline is not an error", async () => {
  const t = setup();
  await t.updater.start("/service-worker.js");
  t.registration.updateError = true;
  await expect(t.updater.check()).resolves.toBeUndefined();
});

test("a browser that refuses the worker leaves the app without one", async () => {
  const t = setup();
  t.container.failToRegister = true;
  await t.updater.start("/service-worker.js");
  expect(t.updater.state()).toBe("unsupported");
});

test("the worker says which build it is", async () => {
  const t = setup();
  const controller = new FakeWorker();
  t.container.controller = controller;
  await t.updater.start("/service-worker.js");
  t.updater.requestInfo();
  expect(controller.posted).toEqual([{ type: "jetlag.status" }]);
  t.container.emit("message", {
    data: { type: "jetlag.status", version: "17", bundleId: "2026.12.25-1" },
  });
  expect(t.updater.info()).toEqual({ version: "17", bundleId: "2026.12.25-1" });
});

test("a build is applied outside a game only", () => {
  expect(outsideGame("/")).toBe(true);
  expect(outsideGame("/rooms/r1")).toBe(true);
  expect(outsideGame("/games/g1")).toBe(false);
  expect(outsideGame("/games/g1/questions/q1")).toBe(false);
});

const PAYLOAD = {
  id: "question_asked",
  category: null,
  threadId: "g1",
  data: { route: "/games/g1", gameId: "g1" },
};

test("taps and received pushes from the worker reach the bridge's events", () => {
  const container = new FakeContainer();
  const module = createPushEventsModule(container);
  const bridge = createWebBridge({ modules: [module] });
  expect(bridge.capabilities.has("push.events.v1")).toBe(true);

  const taps: unknown[] = [];
  const received: unknown[] = [];
  const tap = bridge.push.addListener("tap", (p) => void taps.push(p));
  const got = bridge.push.addListener("received", (p) => void received.push(p));
  expect(container.count("message")).toBe(1);

  container.emit("message", {
    data: { type: "jetlag.push", event: "tap", payload: PAYLOAD },
  });
  container.emit("message", {
    data: { type: "jetlag.push", event: "received", payload: PAYLOAD },
  });
  expect(taps).toEqual([PAYLOAD]);
  expect(received).toEqual([PAYLOAD]);

  // Other messages and payloads the schema rejects are dropped.
  container.emit("message", { data: { type: "other" } });
  container.emit("message", { data: "text" });
  container.emit("message", {
    data: { type: "jetlag.push", event: "tap", payload: { data: 1 } },
  });
  expect(taps).toHaveLength(1);

  tap.remove();
  got.remove();
  expect(container.count("message")).toBe(0);
});

test("without the module the web bridge has no push events", () => {
  const bridge = createWebBridge({ modules: [] });
  expect(bridge.capabilities.has("push.events.v1")).toBe(false);
  expect(() => bridge.push.addListener("tap", () => {})).toThrow();
});
