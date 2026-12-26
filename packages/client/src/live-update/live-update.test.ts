import { BRIDGE_VERSION } from "@jetlag/bridge";
import type { BridgeHello } from "@jetlag/bridge";
import { describe, expect, it } from "vitest";
import { runBootSelfCheck } from "./boot.ts";
import { shellChannel } from "./channel.ts";
import { checkForUpdate, manifestQuery, parseOffer } from "./check.ts";
import type { FetchLike } from "./check.ts";
import type { LiveUpdatePort, ReadyResult } from "./port.ts";
import { createLiveUpdateState, MAX_BAD_BUNDLES } from "./state.ts";
import type { KeyValueStorage } from "./state.ts";

const hello: BridgeHello = {
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "7",
  platform: "android",
  osVersion: "15",
  locale: "en",
  capabilities: [],
};

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
}

/** A plugin whose `ready()` answers are scripted. */
function fakePort(options: {
  current?: string | null;
  next?: string | null;
  downloaded?: string[];
  ready?: Partial<ReadyResult>;
  channel?: string | null;
} = {}) {
  const calls: string[] = [];
  const downloaded = new Set(options.downloaded ?? []);
  let current = options.current ?? null;
  let next = options.next ?? null;
  const port: LiveUpdatePort = {
    ready: () => {
      calls.push("ready");
      return Promise.resolve({
        currentBundleId: current,
        previousBundleId: null,
        rollback: false,
        ...options.ready,
      });
    },
    getCurrentBundle: () => Promise.resolve({ bundleId: current }),
    getNextBundle: () => Promise.resolve({ bundleId: next }),
    getDownloadedBundles: () => Promise.resolve({ bundleIds: [...downloaded] }),
    downloadBundle: (o) => {
      calls.push(`download ${o.bundleId} ${o.checksum} ${o.signature}`);
      downloaded.add(o.bundleId);
      return Promise.resolve();
    },
    setNextBundle: (o) => {
      calls.push(`next ${o.bundleId}`);
      next = o.bundleId;
      return Promise.resolve();
    },
    deleteBundle: (o) => {
      calls.push(`delete ${o.bundleId}`);
      downloaded.delete(o.bundleId);
      return Promise.resolve();
    },
    reload: () => {
      calls.push("reload");
      current = next;
      return Promise.resolve();
    },
    getDeviceId: () => Promise.resolve({ deviceId: "dev 1" }),
    getChannel: () => Promise.resolve({ channel: options.channel ?? null }),
  };
  return { port, calls };
}

const bridge = { hello: () => Promise.resolve(hello) };

describe("boot self-check", () => {
  it("calls ready, remembers the bundle and deletes the others", async () => {
    const { port, calls } = fakePort({
      current: "b2",
      downloaded: ["b1", "b2", "b3"],
      next: "b3",
    });
    const state = createLiveUpdateState(new MemoryStorage());
    const outcome = await runBootSelfCheck({ bridge, port, state });
    expect(outcome).toMatchObject({ status: "ready", bundleId: "b2" });
    expect(state.lastGood()).toBe("b2");
    expect(calls).toEqual(["ready", "delete b1"]);
  });

  it("does not call ready on a major mismatch", async () => {
    const { port, calls } = fakePort();
    const outcome = await runBootSelfCheck({
      bridge: {
        hello: () =>
          Promise.resolve({
            ...hello,
            bridgeVersion: { major: BRIDGE_VERSION.major + 1, minor: 0 },
          }),
      },
      port,
      state: createLiveUpdateState(null),
    });
    expect(outcome.status).toBe("updateRequired");
    expect(calls).toEqual([]);
  });

  it("does not call ready when hello or a check fails", async () => {
    const { port, calls } = fakePort();
    const state = createLiveUpdateState(null);
    const a = await runBootSelfCheck({
      bridge: { hello: () => Promise.reject(new Error("no shell")) },
      port,
      state,
    });
    const b = await runBootSelfCheck({
      bridge,
      port,
      state,
      checks: [() => Promise.reject(new Error("store"))],
    });
    expect(a.status).toBe("failed");
    expect(b.status).toBe("failed");
    expect(calls).toEqual([]);
  });

  it("after a rollback: marks the bundle bad, stages the last good one, reloads", async () => {
    const storage = new MemoryStorage();
    const state = createLiveUpdateState(storage);
    state.setLastGood("good");
    const { port, calls } = fakePort({
      current: null,
      downloaded: ["good", "bad"],
      ready: { rollback: true, previousBundleId: "bad" },
    });
    const outcome = await runBootSelfCheck({ bridge, port, state });
    expect(outcome).toEqual({
      status: "restoring",
      badBundleId: "bad",
      bundleId: "good",
    });
    expect(state.badBundles()).toEqual(["bad"]);
    // The bad zip is deleted, the last good one is kept.
    expect(calls).toEqual(["ready", "next good", "delete bad", "reload"]);
  });

  it("after a rollback with no last good bundle on disk, runs the built-in one", async () => {
    const state = createLiveUpdateState(new MemoryStorage());
    state.setLastGood("gone");
    const { port, calls } = fakePort({
      downloaded: ["bad"],
      ready: { rollback: true, previousBundleId: "bad" },
    });
    const outcome = await runBootSelfCheck({ bridge, port, state });
    expect(outcome).toMatchObject({
      status: "ready",
      rolledBack: true,
      badBundleId: "bad",
    });
    expect(calls).not.toContain("reload");
  });

  it("never restores a bundle that is on the bad list", async () => {
    const state = createLiveUpdateState(new MemoryStorage());
    state.setLastGood("b");
    const { port, calls } = fakePort({
      downloaded: ["b"],
      ready: { rollback: true, previousBundleId: "b" },
    });
    const outcome = await runBootSelfCheck({ bridge, port, state });
    expect(outcome.status).toBe("ready");
    expect(state.lastGood()).toBeNull();
    expect(calls).not.toContain("next b");
  });
});

describe("bad-bundle state", () => {
  it("keeps the newest ids, once each", () => {
    const state = createLiveUpdateState(new MemoryStorage());
    for (let i = 0; i < MAX_BAD_BUNDLES + 5; i++) state.addBadBundle(`b${i}`);
    state.addBadBundle("b30");
    const bad = state.badBundles();
    expect(bad).toHaveLength(MAX_BAD_BUNDLES);
    expect(bad.at(-1)).toBe("b30");
    expect(bad.filter((id) => id === "b30")).toHaveLength(1);
  });

  it("works without storage, and when storage throws", () => {
    for (const storage of [null, throwing()]) {
      const state = createLiveUpdateState(storage);
      state.addBadBundle("x");
      state.setLastGood("x");
      expect(state.badBundles()).toEqual([]);
      expect(state.lastGood()).toBeNull();
    }
  });
});

function throwing(): KeyValueStorage {
  const fail = () => {
    throw new Error("blocked");
  };
  return { getItem: fail, setItem: fail };
}

const offerBody = {
  bundleId: "new-1234abcd",
  url: "https://bundles.example/new.zip?sig=1",
  sha256: "a".repeat(64),
  signature: "c2ln",
  requiresNative: { bridgeMajor: 1, minBridgeMinor: 0, minBuild: 1 },
};

const answer = (status: number, body?: unknown): FetchLike => () =>
  Promise.resolve({ status, json: () => Promise.resolve(body) });

describe("update check", () => {
  const deps = (port: LiveUpdatePort, fetch: FetchLike) => ({
    port,
    state: createLiveUpdateState(new MemoryStorage()),
    hello,
    manifestUrl: "https://api.example/v1/app/bundle",
    channel: "beta",
    fetch,
  });

  it("sends platform, native, bridge, channel, device and the bad list", async () => {
    let seen = "";
    const { port } = fakePort();
    const d = deps(port, (url) => {
      seen = url;
      return Promise.resolve({
        status: 204,
        json: () => Promise.resolve(null),
      });
    });
    d.state.addBadBundle("bad1");
    d.state.addBadBundle("bad2");
    expect(await checkForUpdate(d)).toEqual({ status: "none" });
    expect(seen).toBe(
      "https://api.example/v1/app/bundle?platform=android&native=7&bridge=1.0" +
        "&channel=beta&device=dev%201&exclude=bad1%2Cbad2",
    );
  });

  it("downloads with checksum and signature, then stages for the next start", async () => {
    const { port, calls } = fakePort({ current: "old" });
    const result = await checkForUpdate(deps(port, answer(200, offerBody)));
    expect(result).toEqual({ status: "staged", bundleId: "new-1234abcd" });
    expect(calls).toEqual([
      `download new-1234abcd ${"a".repeat(64)} c2ln`,
      "next new-1234abcd",
    ]);
  });

  it("does nothing when the offer is already running or staged", async () => {
    for (
      const port of [
        fakePort({ current: offerBody.bundleId }).port,
        fakePort({ next: offerBody.bundleId }).port,
      ]
    ) {
      expect(await checkForUpdate(deps(port, answer(200, offerBody)))).toEqual({
        status: "current",
        bundleId: offerBody.bundleId,
      });
    }
  });

  it("ignores an offer for a bundle on the bad list", async () => {
    const { port, calls } = fakePort();
    const d = deps(port, answer(200, offerBody));
    d.state.addBadBundle(offerBody.bundleId);
    expect(await checkForUpdate(d)).toEqual({ status: "none" });
    expect(calls).toEqual([]);
  });

  it("rejects bad answers", async () => {
    const { port } = fakePort();
    await expect(checkForUpdate(deps(port, answer(500)))).rejects.toThrow(
      "500",
    );
    expect(() => parseOffer({ ...offerBody, sha256: "xyz" })).toThrow("sha256");
    expect(() => parseOffer({ ...offerBody, signature: "" })).toThrow(
      "signature",
    );
    expect(() => parseOffer(null)).toThrow();
  });

  it("builds the query in a fixed order", () => {
    expect(manifestQuery(hello, "production", "d", [])).toBe(
      "platform=android&native=7&bridge=1.0&channel=production&device=d&exclude=",
    );
    expect(manifestQuery(hello, "production", "d", [], "web-1")).toBe(
      "platform=android&native=7&bridge=1.0&channel=production&device=d&exclude=&current=web-1",
    );
  });

  const quiet = (onUrl: (url: string) => void): FetchLike => (url) => {
    onUrl(url);
    return Promise.resolve({ status: 204, json: () => Promise.resolve(null) });
  };

  it("names the running bundle, so the api can count the session", async () => {
    let seen = "";
    const { port } = fakePort({ current: "run-1" });
    await checkForUpdate(deps(port, quiet((url) => (seen = url))));
    expect(seen).toContain("&exclude=&current=run-1");
  });

  it("does not name the built-in bundle", async () => {
    let seen = "";
    const { port } = fakePort({ current: null });
    await checkForUpdate(deps(port, quiet((url) => (seen = url))));
    expect(seen).not.toContain("current=");
  });
});

describe("the shell's channel", () => {
  it("is the channel the native setting names", async () => {
    for (const channel of ["production", "beta", "internal"]) {
      expect(await shellChannel(fakePort({ channel }).port)).toBe(channel);
    }
  });

  it("is null when the shell has none, names an unknown one or fails", async () => {
    expect(await shellChannel(fakePort({ channel: null }).port)).toBeNull();
    expect(await shellChannel(fakePort({ channel: "staging" }).port))
      .toBeNull();
    const failing = { getChannel: () => Promise.reject(new Error("no")) };
    expect(await shellChannel(failing)).toBeNull();
  });
});
