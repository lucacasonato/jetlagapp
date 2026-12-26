import { expect, test } from "vitest";
import { ALL_CAPABILITIES } from "../capabilities.ts";
import { BridgeHello } from "../schemas.ts";
import { BRIDGE_EVENTS, BRIDGE_METHODS } from "../protocol.ts";
import { BRIDGE_VERSION, checkCompatibility } from "../version.ts";
import { createWebBridge } from "./index.ts";
import {
  FakeDocument,
  fakeEnv,
  FakeTarget,
  realAtob,
  realCrypto,
} from "./test-env.ts";

const noop = () => {};

/** A browser with everything the web bridge can use. */
function fullEnv() {
  return fakeEnv({
    document: new FakeDocument(),
    window: new FakeTarget(),
    crypto: realCrypto,
    fetch: () =>
      Promise.resolve({ ok: true, status: 200, headers: { get: () => null } }),
    Notification: {
      permission: "default",
      requestPermission: () => Promise.resolve("granted"),
    },
    atob: realAtob,
    PublicKeyCredential: {
      parseCreationOptionsFromJSON: (o) => o,
      parseRequestOptionsFromJSON: (o) => o,
    },
    createImageBitmap: () =>
      Promise.resolve({ width: 1, height: 1, close: noop }),
    MediaRecorder: class {
      static isTypeSupported = () => true;
      mimeType = "audio/mp4";
      ondataavailable = null;
      onstop = null;
      onerror = null;
      start = noop;
      stop = noop;
    },
    AudioContext: class {
      createMediaStreamSource = () => ({ connect: noop });
      createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: noop });
      close = () => Promise.resolve();
    },
    Blob: class {
      size = 0;
      type = "";
      arrayBuffer = () => Promise.resolve(new ArrayBuffer(0));
      slice = () => this;
    },
  }, {
    geolocation: {
      getCurrentPosition: noop,
      watchPosition: () => 1,
      clearWatch: noop,
    },
    permissions: { query: () => Promise.resolve({ state: "prompt" }) },
    vibrate: () => true,
    credentials: {
      create: () => Promise.resolve(null),
      get: () => Promise.resolve(null),
    },
    share: () => Promise.resolve(),
    mediaDevices: {
      getUserMedia: () => Promise.resolve({ getTracks: () => [] }),
    },
    serviceWorker: {
      ready: Promise.resolve({
        pushManager: {
          getSubscription: () => Promise.resolve(null),
          subscribe: () => Promise.reject(new Error("unused")),
        },
      }),
    },
    wakeLock: {
      request: () => Promise.resolve({ release: () => Promise.resolve() }),
    },
  });
}

test("hello describes the web platform with a valid payload", async () => {
  const bridge = createWebBridge({
    env: fullEnv(),
    push: { vapidPublicKey: "AQID" },
  });
  const hello = await bridge.hello();
  expect(BridgeHello.safeParse(hello).success).toBe(true);
  expect(hello).toMatchObject({
    bridgeVersion: BRIDGE_VERSION,
    nativeBuild: "web",
    platform: "web",
    locale: "en-CH",
  });
  expect(new Set(hello.capabilities)).toEqual(bridge.capabilities);
  expect(checkCompatibility(hello)).toBe("ok");
});

test("a full browser reports exactly the capabilities the web can do", () => {
  const bridge = createWebBridge({
    env: fullEnv(),
    push: { vapidPublicKey: "AQID" },
  });
  expect([...bridge.capabilities].sort()).toEqual([
    "app.keepAwake.v1",
    "app.networkChange.v1",
    "app.stateChange.v1",
    "auth.passkey.v1",
    "haptics.v1",
    "location.fix.v1",
    "location.permission.v1",
    "media.audio.v1",
    "media.audioLevel.v1",
    "media.library.v1",
    "media.photo.v1",
    "media.upload.v1",
    "media.video.v1",
    "push.permission.v1",
    "push.register.v1",
    "share.v1",
  ]);
});

test("a bare environment reports no capabilities", () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  expect([...bridge.capabilities]).toEqual([]);
});

test("every capability the web reports exists in the protocol", () => {
  const bridge = createWebBridge({
    env: fullEnv(),
    push: { vapidPublicKey: "AQID" },
  });
  for (const c of bridge.capabilities) expect(ALL_CAPABILITIES).toContain(c);
});

test("every method in the protocol is on the bridge, and nothing else is", () => {
  const bridge = createWebBridge({ env: fullEnv() }) as unknown as Record<
    string,
    unknown
  >;
  const expected = new Set<string>();
  for (const name of Object.keys(BRIDGE_METHODS)) expected.add(name);
  for (const name of Object.keys(BRIDGE_EVENTS)) {
    expected.add(`${name.split(".")[0]}.addListener`);
  }

  const actual = new Set<string>();
  for (const [key, value] of Object.entries(bridge)) {
    if (key === "hello") actual.add("hello");
    else if (value && typeof value === "object" && !(value instanceof Set)) {
      for (const [method, fn] of Object.entries(value)) {
        expect(typeof fn).toBe("function");
        actual.add(`${key}.${method}`);
      }
    }
  }
  expect([...actual].sort()).toEqual([...expected].sort());
});

test("every unsupported method rejects with its capability, sync ones throw", async () => {
  const bridge = createWebBridge({ env: fakeEnv() }) as unknown as Record<
    string,
    Record<string, (...args: unknown[]) => unknown>
  >;
  let checked = 0;
  for (const [name, def] of Object.entries(BRIDGE_METHODS)) {
    // Haptics and diagnostics are always callable on the web.
    if (
      name === "hello" || name.startsWith("haptics.") ||
      name.startsWith("diagnostics.")
    ) continue;
    const [group, method] = name.split(".") as [string, string];
    const call = () => bridge[group]![method]!();
    if ("sync" in def) {
      expect(call, name).toThrowError(
        expect.objectContaining({
          code: "unsupported",
          capability: def.capability,
        }),
      );
    } else {
      await expect(Promise.resolve().then(call), name).rejects.toMatchObject({
        code: "unsupported",
        capability: def.capability,
      });
    }
    checked++;
  }
  expect(checked).toBeGreaterThan(40);
});

test("every unsupported event throws with its capability", () => {
  const bridge = createWebBridge({ env: fakeEnv() }) as unknown as Record<
    string,
    { addListener(e: string, cb: () => void): unknown }
  >;
  for (const [name, def] of Object.entries(BRIDGE_EVENTS)) {
    const [group, event] = name.split(".") as [string, string];
    expect(() => bridge[group]!.addListener(event, noop), name).toThrowError(
      expect.objectContaining({
        code: "unsupported",
        capability: def.capability,
      }),
    );
  }
});

test("an unknown event name throws unsupported", () => {
  const bridge = createWebBridge({ env: fullEnv() }) as unknown as {
    location: { addListener(e: string, cb: () => void): unknown };
  };
  expect(() => bridge.location.addListener("nope", noop)).toThrow(
    /not supported/,
  );
});

test("native-only groups stay unsupported even in a full browser", async () => {
  const bridge = createWebBridge({ env: fullEnv() });
  await expect(bridge.secureStore.get("k" as never)).rejects.toMatchObject({
    code: "unsupported",
  });
  await expect(bridge.courier.status([])).rejects.toMatchObject({
    code: "unsupported",
  });
  await expect(bridge.liveActivity.end("a")).rejects.toMatchObject({
    code: "unsupported",
  });
  await expect(bridge.packs.storage()).rejects.toMatchObject({
    code: "unsupported",
  });
});

test("modules the app adds fill in what the browser can't provide alone", async () => {
  const bridge = createWebBridge({
    env: fullEnv(),
    modules: [{
      capabilities: ["packs.v1"],
      groups: {
        packs: {
          baseUrl: (id) => Promise.resolve(`https://app.example/_packs/${id}/`),
        },
      },
      events: {},
    }],
  });
  expect(bridge.capabilities.has("packs.v1")).toBe(true);
  expect(await bridge.packs.baseUrl("mv_1")).toBe(
    "https://app.example/_packs/mv_1/",
  );
  // What the module leaves out is still unsupported.
  await expect(bridge.packs.storage()).rejects.toMatchObject({
    code: "unsupported",
  });
});
