import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { fuzzCases } from "@jetlag/api/scrub-fuzz";
import { FakeClock } from "@jetlag/time";
import { openDatabase } from "../db/open.ts";
import { migrate } from "../db/migrate.ts";
import { ephemeralMigrations } from "../db/migrations.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import type { Authenticator } from "../api/context.ts";
import {
  type ClientErrorStore,
  ERROR_LIMITS,
  MemoryClientErrorStore,
  SqliteClientErrorStore,
} from "./mod.ts";

const START = Temporal.Instant.from("2026-12-23T10:00:30Z");
const STATIONS = ["Shinjuku Gyoen", "Tokyo Tower", "Meiji Jingu"];

let keyCounter = 0;
const nextKey = () =>
  `01924f4e-0000-7000-8000-${String(++keyCounter).padStart(12, "0")}`;

function report(over: Record<string, unknown> = {}) {
  return {
    kind: "js_error",
    platform: "web",
    release: {
      bundleId: "web-abc123",
      nativeBuild: 0,
      bridge: { major: 1, minor: 0 },
    },
    os: "Android 15",
    device: { modelClass: "phone" },
    occurredAt: "2026-12-23T10:00:00.000Z",
    name: "TypeError",
    message: "x is undefined",
    frames: [
      {
        file: "https://app.example/assets/index-1.js",
        line: 1,
        col: 11,
        fn: "a",
      },
      { file: "https://app.example/assets/index-1.js", line: 1, col: 40 },
    ],
    route: "/games/:id/map",
    breadcrumbs: ["map.pan"],
    count: 1,
    ...over,
  };
}

function setup(
  options: {
    store?: ClientErrorStore;
    authenticator?: Authenticator;
    symbols?: MemoryBlobStore;
  } = {},
) {
  const clock = new FakeClock(START);
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const store = options.store ?? new MemoryClientErrorStore();
  const app = createApp({
    logger,
    errorStore: store,
    ...(options.symbols === undefined ? {} : { symbols: options.symbols }),
    api: {
      clock,
      // One trusted proxy in front: the client address is the last entry.
      trustedProxyHops: 1,
      ...(options.authenticator === undefined
        ? {}
        : { authenticator: options.authenticator }),
    },
  });
  async function post(
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return await app.handler(
      new Request("http://localhost/v1/telemetry/errors", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": nextKey(),
          "x-forwarded-for": "203.0.113.9",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  }
  async function get(path: string): Promise<Response> {
    return await app.handler(new Request(`http://localhost${path}`));
  }
  return { app, clock, lines, store, post, get };
}

const errorLines = (lines: Record<string, unknown>[]) =>
  lines.filter((l) => l["event"] === "client_error");

Deno.test("a batch is accepted with 202 and stored", async () => {
  const t = setup();
  const response = await t.post({
    deviceId: "device-0001",
    reports: [report()],
  });
  assertEquals(response.status, 202);
  assertEquals(await response.json(), { accepted: 1 });
  const [row] = t.store.list(10);
  assert(row !== undefined);
  assertEquals(row.count, 1);
  assertEquals(row.releases, ["web-abc123"]);
  assertEquals(row.firstSeen.toString(), "2026-12-23T10:00:30Z");
  const logged = errorLines(t.lines);
  assertEquals(logged.length, 1);
  assertEquals(logged[0]!["fingerprint"], row.fingerprint);
  assertEquals(logged[0]!["release"], "web-abc123");
  assertEquals(logged[0]!["kind"], "js_error");
});

Deno.test("no session is needed, and a user id is only added when there is one", async () => {
  const user: Authenticator = {
    authenticate: () =>
      Promise.resolve({
        kind: "user",
        userId: "usr_1",
        sessionId: "ses_test",
        deviceId: null,
        emailVerified: true,
        entitlements: [],
        adminScopes: [],
        sessionScope: "user",
        strongAuthAt: null,
      }),
  };
  const anonymous = setup();
  await anonymous.post({ deviceId: "device-0001", reports: [report()] });
  assertEquals("userId" in errorLines(anonymous.lines)[0]!, false);
  const signedIn = setup({ authenticator: user });
  await signedIn.post({ deviceId: "device-0001", reports: [report()] });
  assertEquals(errorLines(signedIn.lines)[0]!["userId"], "usr_1");
});

Deno.test("the same report in a retry with the same key is not counted twice", async () => {
  const t = setup();
  const body = { deviceId: "device-0001", reports: [report()] };
  const key = nextKey();
  await t.post(body, { "idempotency-key": key });
  const again = await t.post(body, { "idempotency-key": key });
  assertEquals(again.status, 202);
  assertEquals(again.headers.get("idempotency-replayed"), "true");
  assertEquals(t.store.list(10)[0]!.count, 1);
});

Deno.test("reports are scrubbed again on receipt", async () => {
  const t = setup();
  const dirty = report({
    message:
      "no station at 35.68123,139.76 for luca@example.com token=abcdefghijkl https://app.example/x?lat=35.68123&lng=139.7",
    name: "Error usr_01HZX3G7K9ABCDEFGHJKMNPQRS",
    route: "/games/01HZX3G7K9ABCDEFGHJKMNPQRS/map?token=abc",
    frames: [{
      file: "https://app.example/a.js?token=abcdefghijkl#x",
      line: 1,
      col: 2,
    }],
    breadcrumbs: ["map.pan", "Shinjuku Gyoen", "a@b.example"],
    os: "Android 15 luca@example.com",
  });
  const response = await t.post({ deviceId: "device-0001", reports: [dirty] });
  assertEquals(response.status, 202);
  const row = t.store.list(1)[0]!;
  const text = JSON.stringify([row, t.lines]);
  for (
    const secret of [
      "35.68123",
      "139.76",
      "luca@example.com",
      "abcdefghijkl",
      "lat=",
      "01HZX3G7K9ABCDEFGHJKMNPQRS",
      "Shinjuku Gyoen",
    ]
  ) assert(!text.includes(secret), secret);
  assertEquals(row.sample.route, "/games/:id/map");
  assertEquals(row.sample.breadcrumbs, ["map.pan"]);
  assertEquals(row.sample.frames[0], {
    file: "https://app.example/a.js",
    line: 1,
    col: 2,
  });
});

Deno.test("messages are cut to 500 characters and lat/lng keys are dropped", async () => {
  const t = setup();
  await t.post({
    deviceId: "device-0001",
    reports: [{
      ...report({ message: "word ".repeat(180) }),
      lat: 1.5,
      lng: 2.5,
    }],
  });
  const row = t.store.list(1)[0]!;
  assertEquals(row.sample.message.length, 500);
  assert(!("lat" in row.sample) && !("lng" in row.sample));
});

Deno.test("the scrubbing fuzzer corpus does not survive a report", async () => {
  const t = setup();
  const cases = fuzzCases(31, 20, []);
  const batches: unknown[][] = [];
  for (let i = 0; i < cases.length; i += 20) {
    batches.push(
      cases.slice(i, i + 20).map((c, n) =>
        report({
          message: c.text,
          name: `Error${i + n}`,
        })
      ),
    );
  }
  let device = 0;
  for (const reports of batches) {
    // 20 reports per batch is the limit, and the device limit is 30 a minute.
    t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const response = await t.post({
      deviceId: `device-${++device}000`,
      reports,
    }, {
      "x-forwarded-for": `198.51.100.${device}`,
    });
    assertEquals(response.status, 202);
  }
  const text = JSON.stringify([t.store.list(1000), t.lines]);
  for (const c of cases) {
    for (const secret of c.secrets) {
      assert(
        !text.includes(JSON.stringify(secret).slice(1, -1)),
        `${c.kind}: ${secret}`,
      );
    }
  }
});

Deno.test("sensitive terms such as station names are removed when configured", async () => {
  const clock = new FakeClock(START);
  const store = new MemoryClientErrorStore();
  const { ErrorTelemetry } = await import("./errors.ts");
  const telemetry = new ErrorTelemetry({
    clock,
    logger: new Logger({ clock, sink: () => {} }),
    store,
    sensitiveTerms: () => STATIONS,
  });
  const cases = fuzzCases(5, 30, STATIONS).filter((c) => c.kind === "station");
  assert(cases.length > 10);
  for (const c of cases) {
    const scrubbed = telemetry.scrub({
      ...(await import("@jetlag/api")).zErrorReport.parse(
        report({ message: c.text }),
      ),
    });
    for (const secret of c.secrets) {
      assert(!scrubbed.message.includes(secret), c.text);
    }
  }
});

Deno.test("bodies over 64 KB are refused with 413 before parsing", async () => {
  const t = setup();
  const big = JSON.stringify({
    deviceId: "device-0001",
    reports: [report({ message: "x".repeat(70_000) })],
  });
  const response = await t.post(big);
  assertEquals(response.status, 413);
  assertEquals((await response.json()).code, "request.too_large");
  assertEquals(t.store.list(10).length, 0);
});

Deno.test("more than 20 reports in a batch are refused", async () => {
  const t = setup();
  const response = await t.post({
    deviceId: "device-0001",
    reports: Array.from({ length: 21 }, () => report()),
  });
  assertEquals(response.status, 422);
});

Deno.test("30 reports a minute per device, then 429", async () => {
  const t = setup();
  const batch = (n: number) => ({
    deviceId: "device-0001",
    reports: Array.from({ length: n }, (_, i) => report({ name: `E${i}` })),
  });
  assertEquals((await t.post(batch(20))).status, 202);
  assertEquals((await t.post(batch(10))).status, 202);
  const limited = await t.post(batch(1));
  assertEquals(limited.status, 429);
  assertEquals((await limited.json()).code, "rate_limit.exceeded");
  // Another device on another network is not affected.
  assertEquals(
    (await t.post({ ...batch(1), deviceId: "device-0002" }, {
      "x-forwarded-for": "198.51.100.1",
    })).status,
    202,
  );
  t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
  assertEquals((await t.post(batch(1))).status, 202);
});

Deno.test("300 reports a minute per /24, whatever the device", async () => {
  const t = setup();
  let status = 202;
  let sent = 0;
  for (let device = 0; status === 202; device++) {
    // The last octet differs, the /24 does not.
    const response = await t.post({
      deviceId: `device-${String(device).padStart(4, "0")}`,
      reports: Array.from({ length: 20 }, (_, i) => report({ name: `E${i}` })),
    }, { "x-forwarded-for": `203.0.113.${device % 250}` });
    status = response.status;
    if (status === 202) sent += 20;
    await response.body?.cancel();
    if (device > 40) break;
  }
  assertEquals(status, 429);
  assertEquals(sent, ERROR_LIMITS.perNetwork);
});

Deno.test("a limited batch stores nothing", async () => {
  const t = setup();
  await t.post({
    deviceId: "device-0001",
    reports: Array.from({ length: 20 }, (_, i) => report({ name: `E${i}` })),
  });
  const before = t.store.list(100).length;
  const response = await t.post({
    deviceId: "device-0001",
    reports: Array.from({ length: 20 }, (_, i) => report({ name: `F${i}` })),
  });
  assertEquals(response.status, 429);
  assertEquals(t.store.list(100).length, before);
});

Deno.test("fingerprints ignore the message and differ by release and frames", async () => {
  const t = setup();
  const send = (over: Record<string, unknown>) =>
    t.post({ deviceId: "device-0001", reports: [report(over)] });
  await send({ message: "first" });
  await send({ message: "second" });
  assertEquals(t.store.list(10).length, 1);
  assertEquals(t.store.list(10)[0]!.count, 2);
  await send({
    release: {
      bundleId: "web-def456",
      nativeBuild: 0,
      bridge: { major: 1, minor: 0 },
    },
  });
  await send({
    frames: [{
      file: "https://app.example/assets/index-1.js",
      line: 9,
      col: 9,
    }],
  });
  assertEquals(t.store.list(10).length, 3);
});

Deno.test("the log line is sampled per fingerprint, the count stays exact", async () => {
  const t = setup();
  for (let i = 0; i < 25; i++) {
    t.clock.advance(Temporal.Duration.from({ seconds: 1 }));
    // Keep inside one minute and under the device limit by changing device.
    await t.post({
      deviceId: `device-${String(i).padStart(4, "0")}`,
      reports: [report()],
    }, {
      "x-forwarded-for": `198.51.${i}.1`,
    });
  }
  const row = t.store.list(1)[0]!;
  assert(row.count === 25);
  // First 10 in the minute, then every tenth: lines 10, then 20 (minute rolled at 30 s).
  assert(errorLines(t.lines).length < 25);
  assert(errorLines(t.lines).length >= 11);
});

Deno.test("above 1000 a minute one in ten reports stands in for the rest", async () => {
  const t = setup();
  for (let i = 0; i < 12; i++) {
    const response = await t.post({
      deviceId: `device-${String(i).padStart(4, "0")}`,
      reports: [report({ count: 100 })],
    }, { "x-forwarded-for": `198.51.${i}.1` });
    assertEquals(response.status, 202);
  }
  const row = t.store.list(1)[0]!;
  // 10 reports of 100 reach 1000. The next two are over: one in ten is kept, at weight 10.
  assert(row.count >= 1000, String(row.count));
  assert(row.count < 1200, String(row.count));
});

Deno.test("breadcrumb and name limits come from the schema", async () => {
  const t = setup();
  const response = await t.post({
    deviceId: "device-0001",
    reports: [
      report({ breadcrumbs: Array.from({ length: 21 }, () => "map.pan") }),
    ],
  });
  assertEquals(response.status, 422);
});

// ---- Stores ----

function sqliteStore(): SqliteClientErrorStore {
  const db = openDatabase(":memory:");
  migrate(db, ephemeralMigrations);
  return new SqliteClientErrorStore(db);
}

for (
  const [name, make] of [
    ["memory", () => new MemoryClientErrorStore()],
    ["sqlite", sqliteStore],
  ] as const
) {
  Deno.test(`${name} store: record, merge, page, resolve, purge`, async () => {
    const store = make();
    const { zErrorReport } = await import("@jetlag/api");
    const sample = zErrorReport.parse(report());
    const at = (s: string) => Temporal.Instant.from(s);
    assertEquals(
      store.record({
        fingerprint: "a".repeat(16),
        report: sample,
        now: at("2026-12-01T00:00:00Z"),
        count: 2,
      }),
      true,
    );
    assertEquals(
      store.record({
        fingerprint: "a".repeat(16),
        report: {
          ...sample,
          release: { ...sample.release, bundleId: "web-new" },
        },
        now: at("2026-12-02T00:00:00Z"),
        count: 3,
      }),
      false,
    );
    store.record({
      fingerprint: "b".repeat(16),
      report: sample,
      now: at("2026-12-03T00:00:00Z"),
      count: 1,
    });
    store.record({
      fingerprint: "c".repeat(16),
      report: sample,
      now: at("2026-12-03T00:00:00Z"),
      count: 1,
    });
    const a = store.get("a".repeat(16))!;
    assertEquals(a.count, 5);
    assertEquals(a.releases, ["web-abc123", "web-new"]);
    assertEquals(a.firstSeen.toString(), "2026-12-01T00:00:00Z");
    assertEquals(a.lastSeen.toString(), "2026-12-02T00:00:00Z");
    assertEquals(a.sample.occurredAt.toString(), "2026-12-23T10:00:00Z");
    // Newest first, ties by fingerprint, paged.
    const first = store.list(2);
    assertEquals(first.map((r) => r.fingerprint[0]), ["c", "b"]);
    const next = store.list(2, {
      lastSeen: first[1]!.lastSeen,
      fingerprint: first[1]!.fingerprint,
    });
    assertEquals(next.map((r) => r.fingerprint[0]), ["a"]);
    assertEquals(store.unresolved(10).length, 3);
    store.setResolved("a".repeat(16), [{
      file: "src/a.ts",
      line: 2,
      col: 1,
      fn: "f",
      generated: "g",
    }], "resolved");
    assertEquals(store.get("a".repeat(16))!.stack?.[0]?.file, "src/a.ts");
    assertEquals(store.get("a".repeat(16))!.symbolication, "resolved");
    assertEquals(store.unresolved(10).length, 2);
    // Thirty days after the last report.
    assertEquals(store.purge(at("2026-12-03T00:00:00Z")), 1);
    assertEquals(store.get("a".repeat(16)), null);
    assertEquals(store.list(10).length, 2);
  });
}

// ---- Symbolication and the admin routes ----

// One map: generated line 1, column 0 -> src/a.ts 1:0 "main", column 10 -> 2:0 "handleTap".
const SOURCE_MAP = JSON.stringify({
  version: 3,
  file: "index-1.js",
  sources: ["../../src/a.ts"],
  names: ["main", "handleTap"],
  mappings: "AAAAA,UACAC",
});

const admin = (scopes: string[]): Authenticator => ({
  authenticate: () =>
    Promise.resolve({
      kind: "user",
      userId: "adm_1",
      sessionId: "ses_test",
      deviceId: null,
      emailVerified: true,
      entitlements: [],
      adminScopes: scopes as never,
      sessionScope: "admin",
      strongAuthAt: null,
    }),
});

Deno.test("admin routes need the errors scope", async () => {
  const anonymous = setup();
  assertEquals((await anonymous.get("/admin/errors")).status, 401);
  const wrong = setup({ authenticator: admin(["unlock"]) });
  assertEquals((await wrong.get("/admin/errors")).status, 403);
  const right = setup({ authenticator: admin(["errors"]) });
  assertEquals((await right.get("/admin/errors")).status, 200);
});

Deno.test("the admin list pages through fingerprints, newest first", async () => {
  const t = setup({ authenticator: admin(["errors"]) });
  for (let i = 0; i < 3; i++) {
    t.clock.advance(Temporal.Duration.from({ seconds: 5 }));
    await t.post({
      deviceId: "device-0001",
      reports: [report({ name: `E${i}` })],
    });
  }
  const page1 = await (await t.get("/admin/errors?limit=2")).json();
  assertEquals(page1.items.map((i: { name: string }) => i.name), ["E2", "E1"]);
  assertNotEquals(page1.nextCursor, null);
  const page2 = await (await t.get(
    `/admin/errors?limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`,
  )).json();
  assertEquals(page2.items.map((i: { name: string }) => i.name), ["E0"]);
  assertEquals(page2.nextCursor, null);
  assertEquals(page1.items[0].symbolicated, false);
  assertEquals(page1.items[0].lastSeen, "2026-12-23T10:00:45.000Z");
});

Deno.test("the detail view resolves the sample stack through the source maps", async () => {
  const symbols = new MemoryBlobStore();
  await symbols.put(
    "js/web-abc123/assets/index-1.js.map",
    new TextEncoder().encode(SOURCE_MAP),
  );
  const t = setup({ authenticator: admin(["errors"]), symbols });
  await t.post({ deviceId: "device-0001", reports: [report()] });
  const fingerprint = t.store.list(1)[0]!.fingerprint;
  const detail = await (await t.get(`/admin/errors/${fingerprint}`)).json();
  assertEquals(detail.symbolication, "resolved");
  assertEquals(detail.symbolicated, true);
  assertEquals(detail.stack[0], {
    file: "src/a.ts",
    line: 2,
    col: 1,
    fn: "handleTap",
    generated: "https://app.example/assets/index-1.js:1:11",
  });
  assertEquals(detail.sample.name, "TypeError");
  // It is kept, and logged once.
  assertEquals(t.store.get(fingerprint)!.symbolication, "resolved");
  assertEquals(
    t.lines.filter((l) => l["event"] === "client_error.resolved").length,
    1,
  );
  await t.get(`/admin/errors/${fingerprint}`);
  assertEquals(
    t.lines.filter((l) => l["event"] === "client_error.resolved").length,
    1,
  );
});

Deno.test("maps are found when the app is served under a base path", async () => {
  const symbols = new MemoryBlobStore();
  await symbols.put(
    "js/web-abc123/assets/index-1.js.map",
    new TextEncoder().encode(SOURCE_MAP),
  );
  const t = setup({ authenticator: admin(["errors"]), symbols });
  await t.post({
    deviceId: "device-0001",
    reports: [report({
      frames: [{
        file: "https://app.example/app/v2/assets/index-1.js",
        line: 1,
        col: 11,
      }],
    })],
  });
  const fingerprint = t.store.list(1)[0]!.fingerprint;
  const detail = await (await t.get(`/admin/errors/${fingerprint}`)).json();
  assertEquals(detail.stack[0].file, "src/a.ts");
});

Deno.test("missing maps are reported and retried, native reports are left to tools/symbolicate", async () => {
  const symbols = new MemoryBlobStore();
  const t = setup({ authenticator: admin(["errors"]), symbols });
  await t.post({ deviceId: "device-0001", reports: [report()] });
  const fingerprint = t.store.list(1)[0]!.fingerprint;
  let detail = await (await t.get(`/admin/errors/${fingerprint}`)).json();
  assertEquals(detail.symbolication, "missing_maps");
  assertEquals(detail.stack[0].file, "https://app.example/assets/index-1.js");
  // The upload lands later.
  await symbols.put(
    "js/web-abc123/assets/index-1.js.map",
    new TextEncoder().encode(SOURCE_MAP),
  );
  detail = await (await t.get(`/admin/errors/${fingerprint}`)).json();
  assertEquals(detail.symbolication, "resolved");

  await t.post({
    deviceId: "device-0001",
    reports: [report({
      kind: "native_crash",
      platform: "ios",
      release: {
        bundleId: "web-abc123",
        nativeBuild: 42,
        bridge: { major: 1, minor: 0 },
      },
      frames: [{
        image: "JetLag",
        uuid: "A1B2C3D4-E5F6-4789-8ABC-DEF012345678",
        offset: 4096,
      }],
    })],
  });
  const native = t.store.list(10).find((r) => r.kind === "native_crash")!;
  const nativeDetail =
    await (await t.get(`/admin/errors/${native.fingerprint}`)).json();
  assertEquals(nativeDetail.symbolication, "unsupported");
  assertEquals(nativeDetail.stack, null);
  // The image UUID survives scrubbing, because symbolication needs it.
  assertEquals(
    nativeDetail.sample.frames[0].uuid,
    "A1B2C3D4-E5F6-4789-8ABC-DEF012345678",
  );

  // Android JVM frames look like JS frames, but R8 names are not in a source map.
  await t.post({
    deviceId: "device-0001",
    reports: [report({
      kind: "native_crash",
      platform: "android",
      release: {
        bundleId: "native",
        nativeBuild: 42,
        bridge: { major: 1, minor: 0 },
      },
      frames: [{ file: "SourceFile", line: 12, col: 0, fn: "a.b.c" }],
    })],
  });
  const jvm = t.store.list(10).find((r) => r.sample.platform === "android")!;
  const jvmDetail = await (await t.get(`/admin/errors/${jvm.fingerprint}`))
    .json();
  assertEquals(jvmDetail.symbolication, "unsupported");
});

Deno.test("an unknown fingerprint is a 404, a malformed one a 422", async () => {
  const t = setup({ authenticator: admin(["errors"]) });
  assertEquals((await t.get(`/admin/errors/${"0".repeat(16)}`)).status, 404);
  assertEquals((await t.get("/admin/errors/nope")).status, 422);
});

Deno.test("symbolicatePending resolves what is waiting", async () => {
  const symbols = new MemoryBlobStore();
  await symbols.put(
    "js/web-abc123/assets/index-1.js.map",
    new TextEncoder().encode(SOURCE_MAP),
  );
  const t = setup({ symbols });
  await t.post({ deviceId: "device-0001", reports: [report()] });
  const { ErrorTelemetry } = await import("./errors.ts");
  const { JsSymbolicator } = await import("./symbolicate.ts");
  const job = new ErrorTelemetry({
    clock: t.clock,
    logger: new Logger({ clock: t.clock, sink: () => {} }),
    store: t.store,
    symbolicator: new JsSymbolicator(symbols),
  });
  assertEquals(await job.symbolicatePending(10), 1);
  assertEquals(t.store.list(1)[0]!.symbolication, "resolved");
  assertEquals(await job.symbolicatePending(10), 0);
});

Deno.test("old fingerprints are purged after 30 days", async () => {
  const clock = new FakeClock(START);
  const store = new MemoryClientErrorStore();
  const { ErrorTelemetry } = await import("./errors.ts");
  const telemetry = new ErrorTelemetry({
    clock,
    logger: new Logger({ clock, sink: () => {} }),
    store,
  });
  const { zErrorReport } = await import("@jetlag/api");
  store.record({
    fingerprint: "a".repeat(16),
    report: zErrorReport.parse(report()),
    now: START,
    count: 1,
  });
  clock.advance(Temporal.Duration.from({ hours: 24 * 29 }));
  assertEquals(telemetry.purge(), 0);
  clock.advance(Temporal.Duration.from({ hours: 25 }));
  assertEquals(telemetry.purge(), 1);
});
