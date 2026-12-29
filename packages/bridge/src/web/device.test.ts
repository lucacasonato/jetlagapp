import { expect, test, vi } from "vitest";
import { createWebBridge } from "./index.ts";
import { FakeDocument, fakeEnv, FakeTarget } from "./test-env.ts";

// --- Share ------------------------------------------------------------------

test("share is unsupported without navigator.share", async () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  expect(bridge.capabilities.has("share.v1")).toBe(false);
  await expect(bridge.share.share({ url: "https://jetlag.example/j/1" }))
    .rejects.toMatchObject({ code: "unsupported", capability: "share.v1" });
});

test("share passes the url and the rendered text", async () => {
  const share = vi.fn(() => Promise.resolve());
  const formatMessage = vi.fn((key: string, args: Record<string, unknown>) =>
    `${key}:${args["code"]}`
  );
  const bridge = createWebBridge({
    env: fakeEnv({}, { share }),
    formatMessage,
  });
  expect(bridge.capabilities.has("share.v1")).toBe(true);
  expect(
    await bridge.share.share({
      url: "https://jetlag.example/j/1",
      textKey: "share.invite",
      args: { code: "ABCD" },
    }),
  ).toEqual({ completed: true });
  expect(share).toHaveBeenCalledWith({
    url: "https://jetlag.example/j/1",
    text: "share.invite:ABCD",
  });
});

test("share without a formatter sends only the url", async () => {
  const share = vi.fn(() => Promise.resolve());
  const bridge = createWebBridge({ env: fakeEnv({}, { share }) });
  await bridge.share.share({
    url: "https://jetlag.example/j/1",
    textKey: "share.invite",
  });
  expect(share).toHaveBeenCalledWith({ url: "https://jetlag.example/j/1" });
});

test("dismissing the share sheet is completed: false", async () => {
  const abort = Object.assign(new Error("dismissed"), { name: "AbortError" });
  const bridge = createWebBridge({
    env: fakeEnv({}, { share: () => Promise.reject(abort) }),
  });
  expect(await bridge.share.share({ url: "https://jetlag.example/" })).toEqual({
    completed: false,
  });
});

test("other share errors are failures", async () => {
  const bridge = createWebBridge({
    env: fakeEnv({}, { share: () => Promise.reject(new Error("boom")) }),
  });
  await expect(bridge.share.share({ url: "https://jetlag.example/" })).rejects
    .toMatchObject({ code: "failed" });
});

// --- Haptics ----------------------------------------------------------------

test("haptics are a no-op without vibrate, and not advertised", () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  expect(bridge.capabilities.has("haptics.v1")).toBe(false);
  expect(() => {
    bridge.haptics.impact("light");
    bridge.haptics.notify("error");
    bridge.haptics.selection();
  }).not.toThrow();
});

test("haptics map to vibration patterns", () => {
  const vibrate = vi.fn(() => true);
  const bridge = createWebBridge({ env: fakeEnv({}, { vibrate }) });
  expect(bridge.capabilities.has("haptics.v1")).toBe(true);
  bridge.haptics.impact("heavy");
  bridge.haptics.notify("success");
  bridge.haptics.selection();
  // A weaker impact is a shorter one.
  bridge.haptics.impact("heavy", 0.5);
  expect(vibrate.mock.calls).toEqual([[40], [[20, 40, 20]], [5], [20]]);
});

test("haptics swallow vibrate errors", () => {
  const bridge = createWebBridge({
    env: fakeEnv({}, {
      vibrate: () => {
        throw new Error("blocked");
      },
    }),
  });
  expect(() => bridge.haptics.selection()).not.toThrow();
});

// --- App --------------------------------------------------------------------

test("stateChange follows page visibility", () => {
  const document = new FakeDocument();
  const bridge = createWebBridge({ env: fakeEnv({ document }) });
  const states: string[] = [];
  const handle = bridge.app.addListener(
    "stateChange",
    (e) => states.push(e.state),
  );
  document.visibilityState = "hidden";
  document.dispatch("visibilitychange");
  document.visibilityState = "visible";
  document.dispatch("visibilitychange");
  expect(states).toEqual(["background", "active"]);
  handle.remove();
  expect(document.count("visibilitychange")).toBe(0);
});

test("networkChange follows online and offline events", () => {
  const window = new FakeTarget();
  const bridge = createWebBridge({ env: fakeEnv({ window }) });
  const events: unknown[] = [];
  const handle = bridge.app.addListener("networkChange", (e) => events.push(e));
  window.dispatch("offline");
  window.dispatch("online");
  expect(events).toEqual([
    { online: false, connection: "none" },
    { online: true, connection: "unknown" },
  ]);
  handle.remove();
  expect(window.count("online") + window.count("offline")).toBe(0);
});

test("urlOpen and memoryWarning never fire on the web", () => {
  const bridge = createWebBridge({
    env: fakeEnv({ document: new FakeDocument() }),
  });
  expect(bridge.capabilities.has("app.urlOpen.v1")).toBe(false);
  expect(() => bridge.app.addListener("urlOpen", () => {})).toThrow(
    /not supported/,
  );
  expect(() => bridge.app.addListener("memoryWarning", () => {})).toThrow(
    /not supported/,
  );
});

test("keepAwake holds a screen wake lock and takes it again when visible", async () => {
  const document = new FakeDocument();
  const released = vi.fn(() => Promise.resolve());
  const request = vi.fn(() => Promise.resolve({ release: released }));
  const bridge = createWebBridge({
    env: fakeEnv({ document }, { wakeLock: { request } }),
  });
  expect(bridge.capabilities.has("app.keepAwake.v1")).toBe(true);

  bridge.app.keepAwake(true);
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("screen");

  // The browser drops the lock when the page is hidden.
  document.visibilityState = "hidden";
  document.dispatch("visibilitychange");
  document.visibilityState = "visible";
  document.dispatch("visibilitychange");
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(2);

  bridge.app.keepAwake(false);
  await Promise.resolve();
  expect(released).toHaveBeenCalledTimes(1);
  expect(document.count("visibilitychange")).toBe(0);
});

test("keepAwake without the Wake Lock API is unsupported", () => {
  const bridge = createWebBridge({
    env: fakeEnv({ document: new FakeDocument() }),
  });
  expect(bridge.capabilities.has("app.keepAwake.v1")).toBe(false);
  expect(() => bridge.app.keepAwake(true)).toThrow(/not supported/);
});
