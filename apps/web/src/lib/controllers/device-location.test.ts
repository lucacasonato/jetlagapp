// Which source reads the position: the shell's own on iOS and Android, the
// browser's only on the web. The web view's geolocation is never touched in a
// shell, because WKWebView would ask the person a second time, for "localhost".
import { describe, expect, it, vi } from "vitest";
import type { GeolocationLike, LocationEvent } from "./ask-location.ts";
import { platformLocation, usesNativeLocation } from "./device-location.ts";
import type { NativeLocationBridge } from "./native-location.ts";
import { nativeLocation } from "./native-location.ts";
import { browserFacts } from "./readiness-report.ts";
import {
  type BrowserEnv,
  shellGeolocationState,
  webBackend,
  withShellLocation,
} from "./web-permissions.ts";

const NOW = Temporal.Instant.from("2026-12-29T10:00:00Z");
const wire = (over: Record<string, unknown> = {}) => ({
  at: NOW.subtract({ seconds: 3 }).toString(),
  lat: 47.37,
  lon: 8.54,
  acc: 6,
  ...over,
});

type Listener = (fix: ReturnType<typeof wire>) => void;

/** A shell whose location service the test drives. */
function shell(
  authorization: "notDetermined" | "whenInUse" | "denied" = "whenInUse",
) {
  const listeners = new Set<Listener>();
  const state = { authorization };
  const calls: string[] = [];
  const location = {
    permissionStatus: vi.fn(() => {
      calls.push("status");
      return Promise.resolve({
        authorization: state.authorization,
        accuracy: "full" as const,
      });
    }),
    requestPermission: vi.fn(() => {
      calls.push("request");
      // The person says yes to the app's own prompt.
      if (state.authorization === "notDetermined") {
        state.authorization = "whenInUse";
      }
      return Promise.resolve({
        authorization: state.authorization,
        accuracy: "full" as const,
      });
    }),
    getCurrent: vi.fn((_maxAgeMs: number) => {
      calls.push("current");
      return Promise.resolve(wire());
    }),
    startWatch: vi.fn(() => {
      calls.push("startWatch");
      return Promise.resolve();
    }),
    stopWatch: vi.fn(() => {
      calls.push("stopWatch");
      return Promise.resolve();
    }),
    addListener: vi.fn((_event: "fix", callback: Listener) => {
      listeners.add(callback);
      return { remove: () => void listeners.delete(callback) };
    }),
  };
  return {
    location: location as unknown as NativeLocationBridge,
    mocks: location,
    state,
    calls,
    emit: (fix = wire()) => listeners.forEach((l) => l(fix)),
    listening: () => listeners.size,
  };
}

/** A browser geolocation that fails the test when anything calls it. */
function forbidden(): GeolocationLike & { touched: () => number } {
  let touched = 0;
  const touch = () => {
    touched++;
    throw new Error("the web view's geolocation was used in a shell");
  };
  return {
    watchPosition: touch,
    getCurrentPosition: touch,
    clearWatch: touch,
    touched: () => touched,
  };
}

const clocks = {
  serverNow: () => NOW,
  localNow: () => NOW,
};

describe("which source is chosen", () => {
  const capabilities = (...names: string[]) => new Set(names);

  it("is the shell's on a shell that offers it, and never touches the web view's geolocation", async () => {
    const native = shell();
    const geolocation = forbidden();
    const env = {
      native: true,
      bridge: {
        capabilities: capabilities("location.foreground.v1"),
        location: native.location,
      },
      geolocation,
      ...clocks,
    };
    expect(usesNativeLocation(env)).toBe(true);
    const source = platformLocation(env)!;
    const heard: LocationEvent[] = [];
    const stop = source.watch((event) => heard.push(event));
    await vi.waitFor(() => expect(native.mocks.startWatch).toHaveBeenCalled());
    native.emit();
    expect(heard).toHaveLength(1);
    expect(await source.current(0)).toMatchObject({ kind: "fix" });
    stop();
    await vi.waitFor(() => expect(native.mocks.stopWatch).toHaveBeenCalled());
    expect(geolocation.touched()).toBe(0);
  });

  it("is the browser's on the web, and the bridge is not asked", async () => {
    const native = shell();
    const calls: string[] = [];
    const geolocation: GeolocationLike = {
      watchPosition: () => (calls.push("watch"), 1),
      getCurrentPosition: (success) => {
        calls.push("current");
        success({
          coords: { latitude: 1, longitude: 2, accuracy: 3 },
          timestamp: NOW.epochMilliseconds,
        });
      },
      clearWatch: () => void calls.push("clear"),
    };
    const env = {
      native: false,
      bridge: {
        capabilities: capabilities("location.foreground.v1"),
        location: native.location,
      },
      geolocation,
      ...clocks,
    };
    expect(usesNativeLocation(env)).toBe(false);
    const source = platformLocation(env)!;
    expect(await source.current(0)).toMatchObject({
      kind: "fix",
      fix: { lat: 1 },
    });
    source.watch(() => {})();
    expect(calls).toEqual(["current", "watch", "clear"]);
    expect(native.calls).toEqual([]);
  });

  it("is the browser's in a shell too old to offer a foreground position", () => {
    const native = shell();
    const env = {
      native: true,
      bridge: {
        capabilities: capabilities("location.session.v1"),
        location: native.location,
      },
      geolocation: undefined,
      ...clocks,
    };
    expect(usesNativeLocation(env)).toBe(false);
  });

  it("is none on the web without geolocation", () => {
    const env = {
      native: false,
      bridge: { capabilities: capabilities(), location: shell().location },
      geolocation: undefined,
      ...clocks,
    };
    expect(platformLocation(env)).toBeUndefined();
  });
});

describe("the shell's position", () => {
  it("is stamped on the server's timeline, and a clock in the future is now", async () => {
    const native = shell();
    const source = nativeLocation({
      location: native.location,
      serverNow: () => NOW.add({ minutes: 5 }),
      localNow: () => NOW,
    });
    const event = await source.current(0);
    expect(event.kind === "fix" && event.fix.fixAt.toString()).toBe(
      NOW.add({ minutes: 5 }).subtract({ seconds: 3 }).toString(),
    );
    native.mocks.getCurrent.mockResolvedValueOnce(
      wire({ at: NOW.add({ hours: 1 }).toString() }),
    );
    const future = await source.current(0);
    expect(future.kind === "fix" && future.fix.fixAt.toString()).toBe(
      NOW.add({ minutes: 5 }).toString(),
    );
    expect(event).toMatchObject({
      kind: "fix",
      fix: { lat: 47.37, lon: 8.54, accuracyM: 6 },
    });
  });

  it("asks the OS once, through the shell's own flow, when nobody has decided", async () => {
    const native = shell("notDetermined");
    const source = nativeLocation({ location: native.location, ...clocks });
    expect(await source.current(0)).toMatchObject({ kind: "fix" });
    expect(native.calls).toEqual(["status", "request", "current"]);
    await source.current(0);
    expect(native.mocks.requestPermission).toHaveBeenCalledTimes(1);
  });

  it("says denied, without reading a position, when the person said no", async () => {
    const native = shell("denied");
    const source = nativeLocation({ location: native.location, ...clocks });
    expect(await source.current(0)).toEqual({ kind: "denied" });
    const heard: LocationEvent[] = [];
    source.watch((event) => heard.push(event));
    await vi.waitFor(() => expect(heard).toEqual([{ kind: "denied" }]));
    expect(native.mocks.getCurrent).not.toHaveBeenCalled();
    expect(native.mocks.startWatch).not.toHaveBeenCalled();
  });

  it("says unavailable when the shell cannot find a position", async () => {
    const native = shell();
    native.mocks.getCurrent.mockRejectedValueOnce(new Error("no fix"));
    const source = nativeLocation({ location: native.location, ...clocks });
    expect(await source.current(0)).toEqual({ kind: "unavailable" });
  });

  it("runs one native watch for every screen and stops it with the last", async () => {
    const native = shell();
    const source = nativeLocation({ location: native.location, ...clocks });
    const a: LocationEvent[] = [];
    const b: LocationEvent[] = [];
    const stopA = source.watch((event) => a.push(event));
    await vi.waitFor(() =>
      expect(native.mocks.startWatch).toHaveBeenCalledTimes(1)
    );
    const stopB = source.watch((event) => b.push(event));
    // The second screen gets the held position at once.
    await vi.waitFor(() => expect(b).toHaveLength(1));
    native.emit();
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(2);
    expect(native.mocks.startWatch).toHaveBeenCalledTimes(1);
    expect(native.listening()).toBe(1);

    stopA();
    await Promise.resolve();
    await Promise.resolve();
    expect(native.mocks.stopWatch).not.toHaveBeenCalled();
    stopB();
    await vi.waitFor(() =>
      expect(native.mocks.stopWatch).toHaveBeenCalledTimes(1)
    );
    expect(native.listening()).toBe(0);
  });
});

describe("the permission in a shell", () => {
  const web: BrowserEnv = {
    query: () =>
      Promise.reject(new Error("the web view's permission was read")),
    locate: () =>
      Promise.reject(new Error("the web view's geolocation was used")),
  };

  it("is read from the shell, in the browser's words", async () => {
    for (
      const [authorization, state] of [
        ["whenInUse", "granted"],
        ["notDetermined", "prompt"],
        ["denied", "denied"],
        ["restricted", "denied"],
      ] as const
    ) {
      const location = {
        permissionStatus: () =>
          Promise.resolve({ authorization, accuracy: "unknown" as const }),
      };
      expect(await shellGeolocationState(location)).toBe(state);
      expect(await browserFacts(location)).toEqual({
        ...(typeof Notification === "undefined"
          ? {}
          : { notifications: Notification.permission }),
        geolocation: state,
      });
    }
  });

  it("is asked through the shell by the location primer, never the web view", async () => {
    const native = shell("notDetermined");
    const backend = webBackend(withShellLocation(web, native.location));
    expect(await backend.status("locationWhileUsing")).toBe("notAsked");
    expect(await backend.request("locationWhileUsing")).toBe("granted");
    expect(await backend.status("locationRun")).toBe("granted");
    expect(native.mocks.requestPermission).toHaveBeenCalledTimes(1);
  });
});
