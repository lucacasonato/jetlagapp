import { expect, test } from "vitest";
import type { Fix } from "../schemas.ts";
import type { GeolocationLike, GeolocationPositionLike } from "./env.ts";
import { createWebBridge } from "./index.ts";
import { FakeDocument, fakeEnv } from "./test-env.ts";

type PositionCb = (p: GeolocationPositionLike) => void;
type ErrorCb = (e: { code: number }) => void;

function fakeGeolocation() {
  const watches = new Map<number, { ok: PositionCb; err: ErrorCb }>();
  const calls = { watch: [] as unknown[], cleared: [] as number[] };
  let next = 1;
  const current: { result: "ok" | { code: number } } = { result: "ok" };
  const geolocation: GeolocationLike = {
    getCurrentPosition(ok, err) {
      if (current.result === "ok") {
        ok({
          coords: {
            latitude: 0,
            longitude: 0,
            accuracy: 1,
            speed: null,
            heading: null,
          },
          timestamp: 0,
        });
      } else err(current.result);
    },
    watchPosition(ok, err, options) {
      const id = next++;
      watches.set(id, { ok, err });
      calls.watch.push(options);
      return id;
    },
    clearWatch(id) {
      watches.delete(id);
      calls.cleared.push(id);
    },
  };
  return { geolocation, watches, calls, current };
}

const position = (over: Partial<GeolocationPositionLike["coords"]> = {}) => ({
  coords: {
    latitude: 47.3769,
    longitude: 8.5417,
    accuracy: 12,
    speed: null,
    heading: null,
    ...over,
  },
  timestamp: 1_782_144_660_123,
});

test("no geolocation: capabilities are absent and calls are unsupported", async () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  expect(bridge.capabilities.has("location.permission.v1")).toBe(false);
  await expect(bridge.location.permissionStatus()).rejects.toMatchObject({
    code: "unsupported",
    capability: "location.permission.v1",
  });
  expect(() => bridge.location.addListener("fix", () => {})).toThrow(
    /not supported/,
  );
});

test("the native upload session is unsupported on the web", async () => {
  const { geolocation } = fakeGeolocation();
  const bridge = createWebBridge({ env: fakeEnv({}, { geolocation }) });
  expect(bridge.capabilities.has("location.fix.v1")).toBe(true);
  expect(bridge.capabilities.has("location.session.v1")).toBe(false);
  await expect(bridge.location.stopSession()).rejects.toMatchObject({
    code: "unsupported",
    capability: "location.session.v1",
  });
});

test("permissionStatus maps the Permissions API", async () => {
  const { geolocation } = fakeGeolocation();
  const state = { value: "prompt" };
  const bridge = createWebBridge({
    env: fakeEnv({}, {
      geolocation,
      permissions: { query: () => Promise.resolve({ state: state.value }) },
    }),
  });
  const read = async () =>
    (await bridge.location.permissionStatus()).authorization;
  expect(await read()).toBe("notDetermined");
  state.value = "granted";
  expect(await read()).toBe("whenInUse");
  state.value = "denied";
  expect(await read()).toBe("denied");
});

test("permissionStatus without the Permissions API is notDetermined", async () => {
  const { geolocation } = fakeGeolocation();
  const bridge = createWebBridge({ env: fakeEnv({}, { geolocation }) });
  expect(await bridge.location.permissionStatus()).toEqual({
    authorization: "notDetermined",
    accuracy: "unknown",
  });
});

test("requestPermission asks via getCurrentPosition", async () => {
  const fake = fakeGeolocation();
  const bridge = createWebBridge({
    env: fakeEnv({}, {
      geolocation: fake.geolocation,
      permissions: { query: () => Promise.resolve({ state: "granted" }) },
    }),
  });
  expect((await bridge.location.requestPermission("whenInUse")).authorization)
    .toBe("whenInUse");
  fake.current.result = { code: 1 };
  expect((await bridge.location.requestPermission("whenInUse")).authorization)
    .toBe("denied");
  // POSITION_UNAVAILABLE: permission was given, so ask the Permissions API.
  fake.current.result = { code: 2 };
  expect((await bridge.location.requestPermission("whenInUse")).authorization)
    .toBe("whenInUse");
});

test("fix listeners share one watchPosition and map positions", () => {
  const fake = fakeGeolocation();
  const bridge = createWebBridge({
    env: fakeEnv({}, { geolocation: fake.geolocation }),
  });
  const a: Fix[] = [];
  const b: Fix[] = [];
  const ha = bridge.location.addListener("fix", (f) => a.push(f));
  const hb = bridge.location.addListener("fix", (f) => b.push(f));
  expect(fake.watches.size).toBe(1);
  expect(fake.calls.watch).toEqual([{
    enableHighAccuracy: true,
    maximumAge: 5000,
  }]);

  fake.watches.get(1)!.ok(position({ speed: 1.5, heading: 270 }));
  expect(a).toEqual([{
    at: "2026-06-22T16:11:00.123Z",
    lat: 47.3769,
    lon: 8.5417,
    acc: 12,
    speed: 1.5,
    heading: 270,
  }]);
  expect(b).toEqual(a);

  ha.remove();
  expect(fake.watches.size).toBe(1);
  hb.remove();
  expect(fake.watches.size).toBe(0);
  expect(fake.calls.cleared).toEqual([1]);
});

test("a stationary fix has no speed or heading", () => {
  const fake = fakeGeolocation();
  const bridge = createWebBridge({
    env: fakeEnv({}, { geolocation: fake.geolocation }),
  });
  const fixes: Fix[] = [];
  bridge.location.addListener("fix", (f) => fixes.push(f));
  fake.watches.get(1)!.ok(position({ speed: 0, heading: Number.NaN }));
  expect(fixes[0]).toMatchObject({ speed: 0 });
  expect(fixes[0]).not.toHaveProperty("heading");
});

test("the watch stops while the page is hidden and resumes when visible", () => {
  const fake = fakeGeolocation();
  const document = new FakeDocument();
  const bridge = createWebBridge({
    env: fakeEnv({ document }, { geolocation: fake.geolocation }),
  });
  const handle = bridge.location.addListener("fix", () => {});
  expect(fake.watches.size).toBe(1);

  document.visibilityState = "hidden";
  document.dispatch("visibilitychange");
  expect(fake.watches.size).toBe(0);

  document.visibilityState = "visible";
  document.dispatch("visibilitychange");
  expect(fake.watches.size).toBe(1);

  handle.remove();
  expect(fake.watches.size).toBe(0);
  expect(document.count("visibilitychange")).toBe(0);
});

test("no watch starts while hidden", () => {
  const fake = fakeGeolocation();
  const document = new FakeDocument();
  document.visibilityState = "hidden";
  const bridge = createWebBridge({
    env: fakeEnv({ document }, { geolocation: fake.geolocation }),
  });
  bridge.location.addListener("fix", () => {});
  expect(fake.watches.size).toBe(0);
  document.visibilityState = "visible";
  document.dispatch("visibilitychange");
  expect(fake.watches.size).toBe(1);
});

test("a permission error ends the watch", () => {
  const fake = fakeGeolocation();
  const bridge = createWebBridge({
    env: fakeEnv({}, { geolocation: fake.geolocation }),
  });
  bridge.location.addListener("fix", () => {});
  fake.watches.get(1)!.err({ code: 2 });
  expect(fake.watches.size).toBe(1);
  fake.watches.get(1)!.err({ code: 1 });
  expect(fake.watches.size).toBe(0);
});
