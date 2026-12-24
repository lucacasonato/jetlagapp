import { describe, expect, it, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello, PackManifest } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const hello = (capabilities: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "ios",
  osVersion: "18",
  locale: "en",
  capabilities,
});

function plugin(
  capabilities: string[],
  over: Partial<NativeBridgePlugin> = {},
): NativeBridgePlugin {
  return { hello: () => Promise.resolve(hello(capabilities)), ...over };
}

const manifest: PackManifest = {
  mapVersionId: "mv_1",
  files: [{
    path: `maps/pm/mv_1/${"a".repeat(64)}.pmtiles`,
    url: "https://bucket.example/x?sig=1",
    sha256: "a".repeat(64),
    bytes: 20,
    chunk: { bytes: 10, sha256: ["b".repeat(64), "c".repeat(64)] },
  }],
  expiresAt: "2026-12-24T12:00:00.000Z" as never,
};

describe("native packs", () => {
  it("passes the manifest through and validates the answers", async () => {
    const downloadPack = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin(["packs.v1"], {
        downloadPack,
        packStatus: () =>
          Promise.resolve({
            mapVersionId: "mv_1",
            state: "downloading",
            bytesDownloaded: 5,
            totalBytes: 20,
          }),
        removePack: () => Promise.resolve(),
        packBaseUrl: () =>
          Promise.resolve({ url: "jetlag-pack://localhost/mv_1/" }),
        packStorage: () => Promise.resolve({ used: 1, free: 2 }),
      }),
    });
    await bridge.packs.download(manifest);
    expect(downloadPack).toHaveBeenCalledWith({ manifest });
    expect((await bridge.packs.status("mv_1")).state).toBe("downloading");
    expect(await bridge.packs.baseUrl("mv_1")).toBe(
      "jetlag-pack://localhost/mv_1/",
    );
    expect(await bridge.packs.storage()).toEqual({ used: 1, free: 2 });
    await bridge.packs.remove("mv_1");
  });

  it("rejects an answer that is not a status, and maps plugin errors", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin(["packs.v1"], {
        downloadPack: () =>
          Promise.reject(Object.assign(new Error("full"), { code: "busy" })),
        packStatus: () => Promise.resolve({ state: "nope" }),
        removePack: () => Promise.resolve(),
        packBaseUrl: () => Promise.resolve({ url: "jetlag-pack://x/" }),
        packStorage: () => Promise.resolve({ used: 0, free: 0 }),
      }),
    });
    await expect(bridge.packs.status("mv_1")).rejects.toThrow();
    const error = await bridge.packs.download(manifest).catch((e: unknown) =>
      e
    );
    expect(isBridgeError(error, "busy")).toBe(true);
  });

  it("stays unsupported when the shell does not advertise it", async () => {
    const bridge = await createNativeBridge({ plugin: plugin([]) });
    expect(bridge.capabilities.has("packs.v1")).toBe(false);
    const error = await bridge.packs.storage().catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});

describe("native courier", () => {
  const request = {
    id: "0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e",
    method: "POST",
    path: "/v1/games/g1/intents",
    headers: { "idempotency-key": "0198f1c0-7e2a-7b3c-8d4e-5f6a7b8c9d0e" },
    body: "{}",
    notAfter: "2026-12-24T12:00:00.000Z",
  } as const;

  it("hands over a request, reads statuses and relays events", async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const courierEnqueue = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin(["courier.v1"], {
        courierEnqueue,
        courierStatus: () =>
          Promise.resolve({
            statuses: [
              { id: "a", state: "sent" },
              {
                id: "b",
                state: "delivered",
                receivedAt: "2026-12-24T11:00:00.000Z",
              },
              { id: "c", state: "failed", problemCode: "answer.too_late" },
            ],
          }),
        addListener: (event, cb) => {
          listeners.set(event, cb);
          return Promise.resolve({ remove: () => Promise.resolve() });
        },
      }),
    });
    await bridge.courier.enqueue(request as never);
    expect(courierEnqueue).toHaveBeenCalledWith({ request });
    const statuses = await bridge.courier.status(["a", "b", "c"]);
    expect(statuses.map((s) => s.state)).toEqual([
      "sent",
      "delivered",
      "failed",
    ]);

    const delivered = vi.fn();
    const failed = vi.fn();
    bridge.courier.addListener("delivered", delivered);
    bridge.courier.addListener("failed", failed);
    listeners.get("courierDelivered")!({
      id: "b",
      receivedAt: "2026-12-24T11:00:00.000Z",
    });
    listeners.get("courierFailed")!({ id: "c", problemCode: "x" });
    listeners.get("courierFailed")!({ nonsense: true });
    expect(delivered).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("stays unsupported when the shell does not advertise it", async () => {
    const bridge = await createNativeBridge({ plugin: plugin([]) });
    const error = await bridge.courier.status([]).catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});

describe("native app state", () => {
  function fakeDocument() {
    const listeners = new Set<() => void>();
    return {
      visibilityState: "visible",
      listeners,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      createElement: () => {
        throw new Error("unused");
      },
    };
  }

  it("reports page visibility as the app state", async () => {
    const document = fakeDocument();
    const bridge = await createNativeBridge({
      plugin: plugin(["app.stateChange.v1"]),
      env: { document },
    });
    const seen: string[] = [];
    const handle = bridge.app.addListener(
      "stateChange",
      (e) => seen.push(e.state),
    );
    document.visibilityState = "hidden";
    for (const l of document.listeners) l();
    document.visibilityState = "visible";
    for (const l of document.listeners) l();
    expect(seen).toEqual(["background", "active"]);
    handle.remove();
    expect(document.listeners.size).toBe(0);
  });

  it("is not offered unless the shell lists it", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin([]),
      env: { document: fakeDocument() },
    });
    expect(() => bridge.app.addListener("stateChange", () => {})).toThrow(
      /not supported/,
    );
  });
});
