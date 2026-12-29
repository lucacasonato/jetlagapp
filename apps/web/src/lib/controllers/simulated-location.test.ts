// The simulated location: when it may be on, what it keeps, and how it sits in
// front of the device's own position.
import { describe, expect, it, vi } from "vitest";
import type { RuntimeConfig } from "../config.ts";
import { DEV_CONFIG, loadConfig, simulatedLocationOn } from "../config.ts";
import type { LocationEvent, LocationSource } from "./ask-location.ts";
import {
  HEARTBEAT_MS,
  SIMULATED_ACCURACY_M,
  SimulatedLocation,
  STORAGE_KEY,
} from "./simulated-location.ts";

const production: RuntimeConfig = {
  apiUrl: "https://api.example.com",
  bundleId: "1",
};
const staging: RuntimeConfig = { ...production, appEnv: "staging" };
const local: RuntimeConfig = { ...production, appEnv: "local" };

describe("when it may be on", () => {
  it("is off in a production config, even in a bundle that has it", () => {
    expect(simulatedLocationOn(production, true)).toBe(false);
    expect(simulatedLocationOn({ ...production, appEnv: "production" }, true))
      .toBe(false);
  });

  it("is off in a bundle without it, whatever the config says", () => {
    for (const config of [production, staging, local]) {
      expect(simulatedLocationOn(config, false)).toBe(false);
    }
  });

  it("is on in local and staging, in a bundle that has it", () => {
    expect(simulatedLocationOn(local, true)).toBe(true);
    expect(simulatedLocationOn(staging, true)).toBe(true);
  });

  it("is off for a config that is not understood", () => {
    const odd = { ...production, appEnv: "prod" } as unknown as RuntimeConfig;
    expect(simulatedLocationOn(odd, true)).toBe(false);
  });

  it("a page without a config.json is a dev page, a production config.json is not", async () => {
    expect(simulatedLocationOn(DEV_CONFIG, true)).toBe(true);
    const missing = await loadConfig(() =>
      Promise.resolve(new Response("", { status: 404 }))
    );
    expect(missing).toBe(DEV_CONFIG);
    const served = await loadConfig(() =>
      Promise.resolve(Response.json({ apiUrl: "", bundleId: "x" }))
    );
    expect(simulatedLocationOn(served, true)).toBe(false);
  });
});

/** A `Storage` that remembers, or throws as blocked site data does. */
function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe("arming, placing and stopping", () => {
  it("goes off, armed, on and back", () => {
    const sim = new SimulatedLocation();
    const modes: string[] = [];
    sim.onChange(() => modes.push(sim.mode));
    expect(sim.mode).toBe("off");
    sim.arm();
    sim.place({ lat: 43.73, lon: 7.42 });
    sim.stop();
    expect(modes).toEqual(["armed", "on", "off"]);
    expect(sim.point).toBeUndefined();
  });

  it("the shortcut arms, and cancels when it is armed", () => {
    const sim = new SimulatedLocation();
    sim.toggleArm();
    expect(sim.mode).toBe("armed");
    sim.toggleArm();
    expect(sim.mode).toBe("off");
  });

  it("cancelling leaves the position as it was", () => {
    const sim = new SimulatedLocation();
    sim.place({ lat: 1, lon: 2 });
    sim.arm();
    expect(sim.mode).toBe("armed");
    sim.cancel();
    expect(sim.mode).toBe("on");
    expect(sim.point).toEqual({ lat: 1, lon: 2 });
  });

  it("stopping ends an armed click too, and says nothing when there is nothing to stop", () => {
    const sim = new SimulatedLocation();
    const heard = vi.fn();
    sim.onChange(heard);
    sim.stop();
    expect(heard).not.toHaveBeenCalled();
    sim.arm();
    sim.stop();
    expect(sim.mode).toBe("off");
  });
});

describe("one tab session", () => {
  it("keeps the position in the storage it is given, and a reload reads it", () => {
    const storage = memory();
    new SimulatedLocation({ storage }).place({ lat: 43.7311, lon: 7.42 });
    expect(JSON.parse(storage.items.get(STORAGE_KEY)!)).toEqual({
      lat: 43.7311,
      lon: 7.42,
    });
    const reloaded = new SimulatedLocation({ storage });
    expect(reloaded.mode).toBe("on");
    expect(reloaded.point).toEqual({ lat: 43.7311, lon: 7.42 });
  });

  it("stopping forgets it", () => {
    const storage = memory();
    const sim = new SimulatedLocation({ storage });
    sim.place({ lat: 1, lon: 2 });
    sim.stop();
    expect(storage.items.size).toBe(0);
    expect(new SimulatedLocation({ storage }).mode).toBe("off");
  });

  it("is armed only for the page, not across a reload", () => {
    const storage = memory();
    new SimulatedLocation({ storage }).arm();
    expect(new SimulatedLocation({ storage }).mode).toBe("off");
  });

  it("ignores what it cannot use", () => {
    for (
      const text of [
        "nope",
        "null",
        "[]",
        '{"lat":"1","lon":2}',
        '{"lat":91,"lon":0}',
        '{"lat":0,"lon":181}',
        '{"lat":null,"lon":0}',
      ]
    ) {
      const storage = memory({ [STORAGE_KEY]: text });
      expect(new SimulatedLocation({ storage }).mode).toBe("off");
    }
  });

  it("works without storage, and when storage throws", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const sim = new SimulatedLocation({ storage: blocked });
    sim.place({ lat: 1, lon: 2 });
    expect(sim.mode).toBe("on");
    sim.stop();
    expect(sim.mode).toBe("off");
  });
});

const NOW = Temporal.Instant.from("2026-12-29T10:00:00Z");

/** A device whose position the test moves. */
function device() {
  const watchers = new Set<(event: LocationEvent) => void>();
  let stopped = 0;
  const fix = (lat: number, lon: number): LocationEvent => ({
    kind: "fix",
    fix: { lat, lon, accuracyM: 12, fixAt: NOW },
  });
  const source: LocationSource = {
    watch(listener) {
      watchers.add(listener);
      return () => {
        watchers.delete(listener);
        stopped++;
      };
    },
    current: () => Promise.resolve(fix(10, 20)),
  };
  return {
    source,
    fix,
    emit: (event: LocationEvent) => watchers.forEach((w) => w(event)),
    watching: () => watchers.size,
    stopped: () => stopped,
  };
}

/** Timers the test runs by hand. */
function timers() {
  const active = new Map<number, () => void>();
  let next = 1;
  return {
    setInterval: (callback: () => void) => {
      active.set(next, callback);
      return next++;
    },
    clearInterval: (id: unknown) => void active.delete(id as number),
    tick: () => [...active.values()].forEach((callback) => callback()),
    count: () => active.size,
  };
}

/** The microtasks that deliver a position have run. */
const flush = () => Promise.resolve().then(() => Promise.resolve());

const clockOf = (instant: () => Temporal.Instant) => instant;

/** A simulator with timers that only move when a test says so. */
function fresh(
  storage?: ReturnType<typeof memory>,
  clock: ReturnType<typeof timers> = timers(),
): SimulatedLocation {
  return new SimulatedLocation({
    storage,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
  });
}

describe("in front of the device's position", () => {
  it("gives the device's own fixes while nothing is simulated", async () => {
    const real = device();
    const sim = fresh();
    const source = sim.override(real.source, () => NOW);
    const heard: LocationEvent[] = [];
    source.watch((event) => heard.push(event));
    real.emit(real.fix(1, 2));
    expect(heard).toEqual([real.fix(1, 2)]);
    expect(await source.current()).toEqual(real.fix(10, 20));
  });

  it("gives the made-up position at once when one is set, and drops the device's", async () => {
    const real = device();
    const sim = fresh();
    const source = sim.override(real.source, () => NOW);
    const heard: LocationEvent[] = [];
    source.watch((event) => heard.push(event));
    sim.place({ lat: 43.73, lon: 7.42 });
    await flush();
    expect(heard).toEqual([{
      kind: "fix",
      fix: {
        lat: 43.73,
        lon: 7.42,
        accuracyM: SIMULATED_ACCURACY_M,
        fixAt: NOW,
      },
    }]);
    // The device goes on reporting. It does not reach the screen.
    real.emit(real.fix(1, 2));
    expect(heard).toHaveLength(1);
    const current = await source.current(0);
    expect(current).toEqual(heard[0]);
  });

  it("takes a made-up fix at the moment it is asked for (an answer needs a fresh one)", async () => {
    let clock = NOW;
    const sim = fresh();
    sim.place({ lat: 1, lon: 2 });
    const source = sim.override(undefined, clockOf(() => clock));
    clock = NOW.add({ minutes: 10 });
    const event = await source.current(0);
    expect(event.kind === "fix" && event.fix.fixAt.equals(clock)).toBe(true);
  });

  it("starts with the position kept from before a reload", async () => {
    const storage = memory({ [STORAGE_KEY]: '{"lat":5,"lon":6}' });
    const sim = fresh(storage);
    const heard: LocationEvent[] = [];
    sim.override(device().source, () => NOW).watch((e) => heard.push(e));
    await flush();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ kind: "fix", fix: { lat: 5, lon: 6 } });
  });

  it("follows a new click, and keeps the fix young while it is on", async () => {
    const clock = timers();
    const sim = fresh(undefined, clock);
    const source = sim.override(device().source, () => NOW);
    const heard: LocationEvent[] = [];
    source.watch((event) => heard.push(event));
    expect(clock.count()).toBe(0);
    sim.place({ lat: 1, lon: 2 });
    sim.place({ lat: 3, lon: 4 });
    await flush();
    expect(heard.map((e) => e.kind === "fix" && e.fix.lat)).toEqual([1, 3]);
    expect(clock.count()).toBe(1);
    clock.tick();
    await flush();
    expect(heard).toHaveLength(3);
    expect(HEARTBEAT_MS).toBeLessThan(10_000);
  });

  it("goes back to the device when it stops", async () => {
    const real = device();
    const clock = timers();
    const sim = fresh(undefined, clock);
    const heard: LocationEvent[] = [];
    sim.override(real.source, () => NOW).watch((e) => heard.push(e));
    sim.place({ lat: 1, lon: 2 });
    sim.stop();
    expect(clock.count()).toBe(0);
    await flush();
    expect(heard.at(-1)).toEqual(real.fix(10, 20));
    real.emit(real.fix(7, 8));
    expect(heard.at(-1)).toEqual(real.fix(7, 8));
  });

  it("lets go of everything when the watch ends", () => {
    const real = device();
    const clock = timers();
    const sim = fresh(undefined, clock);
    const stop = sim.override(real.source, () => NOW).watch(() => {});
    sim.place({ lat: 1, lon: 2 });
    stop();
    expect(real.watching()).toBe(0);
    expect(real.stopped()).toBe(1);
    expect(clock.count()).toBe(0);
    // No one is listening: a click does not start anything.
    sim.place({ lat: 3, lon: 4 });
    expect(clock.count()).toBe(0);
  });

  it("works on a device with no geolocation of its own", async () => {
    const sim = fresh();
    const source = sim.override(undefined, () => NOW);
    const heard: LocationEvent[] = [];
    source.watch((event) => heard.push(event));
    await flush();
    expect(heard).toEqual([{ kind: "unavailable" }]);
    expect(await source.current()).toEqual({ kind: "unavailable" });
    sim.place({ lat: 1, lon: 2 });
    await flush();
    expect(heard.at(-1)).toMatchObject({ kind: "fix", fix: { lat: 1 } });
  });

  it("never answers inside the call that asked, so a screen that starts its watch while it works out its state does not loop", async () => {
    const sim = fresh(undefined);
    sim.place({ lat: 1, lon: 2 });
    const source = sim.override(device().source, () => NOW);
    let starts = 0;
    let watching: (() => void) | undefined;
    // What the questions screens do: start the watch when a recompute finds
    // none, and recompute on every position it hears.
    const recompute = (): void => {
      if (watching !== undefined) return;
      starts++;
      if (starts > 5) throw new Error("the watch was started again and again");
      watching = source.watch(() => recompute());
    };
    recompute();
    await flush();
    expect(starts).toBe(1);
    watching?.();
  });

  it("says nothing to a watch that has ended", async () => {
    const sim = fresh(undefined);
    const heard: LocationEvent[] = [];
    const stop = sim.override(undefined, () => NOW).watch((e) => heard.push(e));
    stop();
    await flush();
    expect(heard).toEqual([]);
  });
});

describe("sent to the server", () => {
  const sent = () => {
    const fixes: { lat: number; lon: number; accuracyM: number }[] = [];
    return {
      fixes,
      send: (fix: { lat: number; lon: number; accuracyM: number }) => {
        fixes.push(fix);
        return Promise.resolve();
      },
    };
  };

  it("goes out when a position is placed, again as it stays young, and ends with it", () => {
    const clock = timers();
    const sim = fresh(undefined, clock);
    const out = sent();
    const stop = sim.uplink({ now: () => NOW, send: out.send });
    expect(out.fixes).toEqual([]);
    sim.arm();
    expect(out.fixes).toEqual([]);
    sim.place({ lat: 1, lon: 2 });
    expect(out.fixes).toHaveLength(1);
    expect(out.fixes[0]).toMatchObject({ lat: 1, lon: 2 });
    clock.tick();
    expect(out.fixes).toHaveLength(2);
    sim.place({ lat: 3, lon: 4 });
    expect(out.fixes.at(-1)).toMatchObject({ lat: 3, lon: 4 });
    sim.stop();
    expect(clock.count()).toBe(0);
    const total = out.fixes.length;
    clock.tick();
    expect(out.fixes).toHaveLength(total);
    stop();
  });

  it("starts with the position kept from before a reload", () => {
    const out = sent();
    const sim = fresh(memory({ [STORAGE_KEY]: '{"lat":5,"lon":6}' }));
    const stop = sim.uplink({ now: () => NOW, send: out.send });
    expect(out.fixes).toHaveLength(1);
    stop();
  });

  it("a refused upload is not an error: the next one tries again", async () => {
    const clock = timers();
    const sim = fresh(undefined, clock);
    let calls = 0;
    const stop = sim.uplink({
      now: () => NOW,
      send: () => {
        calls++;
        return Promise.reject(new Error("refused"));
      },
    });
    sim.place({ lat: 1, lon: 2 });
    clock.tick();
    await flush();
    expect(calls).toBe(2);
    stop();
    expect(clock.count()).toBe(0);
  });
});
