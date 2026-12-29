import { describe, expect, it, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import { ClockOffset } from "../schemas.ts";
import type {
  BridgeHello,
  GameActivityState,
  LocationSessionConfig,
} from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "android",
  osVersion: "16",
  locale: "en",
  capabilities,
});

function plugin(
  capabilities: string[],
  over: Partial<NativeBridgePlugin> = {},
): NativeBridgePlugin {
  return { hello: () => Promise.resolve(hello(capabilities)), ...over };
}

const config: LocationSessionConfig = {
  gameId: "g1",
  uploadUrl: "https://api.example/v1/games/g1/locations",
  uploadToken: "token",
  profile: "active",
  until: "2026-12-24T18:00:00.000Z" as never,
  clockOffset: "-PT1.5S" as never,
};

const status = {
  state: "running",
  profile: "active",
  lastFixAt: "2026-12-24T12:00:00.000Z",
  lastUploadAt: null,
  queued: 3,
  battery: { level: 0.8, lowPower: false },
};

describe("native location", () => {
  it("passes sessions through and validates the answers", async () => {
    const locationStartSession = vi.fn(() => Promise.resolve());
    const locationUpdateSession = vi.fn(() => Promise.resolve());
    const locationStopSession = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin(["location.permission.v1", "location.session.v1"], {
        locationPermissionStatus: () =>
          Promise.resolve({ authorization: "whenInUse", accuracy: "full" }),
        locationRequestPermission: () =>
          Promise.resolve({ authorization: "denied", accuracy: "unknown" }),
        locationStartSession,
        locationUpdateSession,
        locationStopSession,
        locationGetStatus: () => Promise.resolve(status),
      }),
    });
    expect((await bridge.location.permissionStatus()).authorization).toBe(
      "whenInUse",
    );
    expect(
      (await bridge.location.requestPermission("whenInUse")).authorization,
    ).toBe("denied");
    await bridge.location.startSession(config);
    expect(locationStartSession).toHaveBeenCalledWith({ config });
    await bridge.location.updateSession({ profile: "endgame-hider" });
    expect(locationUpdateSession).toHaveBeenCalledWith({
      patch: { profile: "endgame-hider" },
    });
    await bridge.location.stopSession();
    expect(locationStopSession).toHaveBeenCalled();
    expect((await bridge.location.getStatus()).queued).toBe(3);
  });

  it("rejects a status that is not one, and maps plugin errors", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin(["location.session.v1"], {
        locationStartSession: () =>
          Promise.reject(
            Object.assign(new Error("denied"), { code: "permissionDenied" }),
          ),
        locationUpdateSession: () => Promise.resolve(),
        locationStopSession: () => Promise.resolve(),
        locationGetStatus: () => Promise.resolve({ state: "flying" }),
      }),
    });
    await expect(bridge.location.getStatus()).rejects.toThrow();
    const error = await bridge.location.startSession(config).catch((
      e: unknown,
    ) => e);
    expect(isBridgeError(error, "permissionDenied")).toBe(true);
  });

  it("relays fixes and status changes, and ignores payloads that are not valid", async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const bridge = await createNativeBridge({
      plugin: plugin(["location.fix.v1", "location.status.v1"], {
        addListener: (event, cb) => {
          listeners.set(event, cb);
          return Promise.resolve({ remove: () => Promise.resolve() });
        },
      }),
    });
    const onFix = vi.fn();
    const onStatus = vi.fn();
    bridge.location.addListener("fix", onFix);
    bridge.location.addListener("status", onStatus);
    const fix = {
      at: "2026-12-24T12:00:00.000Z",
      lat: 47.37,
      lon: 8.54,
      acc: 6,
    };
    listeners.get("locationFix")!(fix);
    listeners.get("locationFix")!({ ...fix, lat: 200 });
    listeners.get("locationStatus")!({
      ...status,
      state: "paused",
      reason: "server",
    });
    expect(onFix).toHaveBeenCalledTimes(1);
    expect(onFix).toHaveBeenCalledWith(fix);
    expect(onStatus).toHaveBeenCalledWith(
      expect.objectContaining({ state: "paused", reason: "server" }),
    );
  });

  it("reads the foreground position from the shell, one fix or a watch", async () => {
    const fix = {
      at: "2026-12-24T12:00:00.000Z",
      lat: 47.37,
      lon: 8.54,
      acc: 6,
    };
    const locationGetCurrent = vi.fn(() => Promise.resolve(fix));
    const locationStartWatch = vi.fn(() => Promise.resolve());
    const locationStopWatch = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin(["location.foreground.v1"], {
        locationGetCurrent,
        locationStartWatch,
        locationStopWatch,
      }),
    });
    expect(bridge.capabilities.has("location.foreground.v1")).toBe(true);
    expect(await bridge.location.getCurrent(20_000)).toEqual(fix);
    expect(locationGetCurrent).toHaveBeenCalledWith({ maxAgeMs: 20_000 });
    await bridge.location.startWatch();
    await bridge.location.stopWatch();
    expect(locationStartWatch).toHaveBeenCalledTimes(1);
    expect(locationStopWatch).toHaveBeenCalledTimes(1);
  });

  it("refuses a foreground position that is not valid, and one the shell denies", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin(["location.foreground.v1"], {
        locationGetCurrent: () => Promise.resolve({ lat: 200 }),
        locationStartWatch: () => Promise.resolve(),
        locationStopWatch: () => Promise.resolve(),
      }),
    });
    await expect(bridge.location.getCurrent(0)).rejects.toThrow();
    const denied = await createNativeBridge({
      plugin: plugin(["location.foreground.v1"], {
        locationGetCurrent: () =>
          Promise.reject({ code: "permissionDenied", message: "location" }),
        locationStartWatch: () => Promise.resolve(),
        locationStopWatch: () => Promise.resolve(),
      }),
    });
    const error = await denied.location.getCurrent(0).catch((e: unknown) => e);
    expect(isBridgeError(error, "permissionDenied")).toBe(true);
  });

  it("stays unsupported when the shell does not advertise it", async () => {
    const bridge = await createNativeBridge({ plugin: plugin([]) });
    expect(bridge.capabilities.has("location.session.v1")).toBe(false);
    const error = await bridge.location.stopSession().catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
    expect(() => bridge.location.addListener("status", () => {})).toThrow();
  });
});

describe("clock offset", () => {
  it("accepts a signed offset and rejects other shapes", () => {
    for (const ok of ["PT0S", "PT1.5S", "-PT2S", "-PT1M30S"]) {
      expect(ClockOffset.safeParse(ok).success).toBe(true);
    }
    for (const bad of ["PT", "-P1D", "1.5", "--PT1S", "PT-1S"]) {
      expect(ClockOffset.safeParse(bad).success).toBe(false);
    }
  });
});

const activity = {
  gameId: "g1",
  role: "seeker",
  phase: "seeking",
  clock: { direction: "up", at: "2026-12-25T10:00:00.000Z" },
  until: "2026-12-25T18:00:00.000Z",
  pendingDeadline: null,
  sharing: "sharing",
} as GameActivityState;

describe("native live activity", () => {
  it("starts, updates and ends the activity", async () => {
    const liveActivityStart = vi.fn(() =>
      Promise.resolve({ activityId: "a1", pushToken: "ab12" })
    );
    const liveActivityUpdate = vi.fn(() => Promise.resolve());
    const liveActivityEnd = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin(["liveActivity.v1"], {
        liveActivityStart,
        liveActivityUpdate,
        liveActivityEnd,
      }),
    });
    const handle = await bridge.liveActivity.start(activity);
    expect(handle).toEqual({ activityId: "a1", pushToken: "ab12" });
    await bridge.liveActivity.update("a1", activity);
    expect(liveActivityUpdate).toHaveBeenCalledWith({
      activityId: "a1",
      state: activity,
    });
    await bridge.liveActivity.end("a1");
    expect(liveActivityEnd).toHaveBeenCalledWith({ activityId: "a1" });
  });

  it("is unsupported without the capability", async () => {
    const bridge = await createNativeBridge({ plugin: plugin([]) });
    const error = await bridge.liveActivity.start(activity).catch((e) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});
