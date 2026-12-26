import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { createSign, generateKeyPairSync } from "node:crypto";
import { FakeClock } from "@jetlag/time";
import type { BundleRelease } from "@jetlag/api";
import { ciBearer, FakeGithub, testCiAuth } from "../auth/ci-testing.ts";
import { openStorage } from "../db/open.ts";
import { DeployState } from "../deploy/mod.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { sha256Hex } from "./signature.ts";
import {
  BundleError,
  bundleKey,
  BundleService,
  BundleStore,
  type FrozenRollout,
  inRollout,
  SqliteHealthStore,
} from "./mod.ts";

const START = Temporal.Instant.from("2026-12-24T10:00:00Z");

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

function sign(bytes: Uint8Array, key = privateKey): string {
  return createSign("RSA-SHA256").update(bytes).sign(key, "base64");
}

const COMPATIBLE = { bridgeMajor: 1, minBridgeMinor: 0, minBuild: 1 };

async function setup(
  options: {
    publicKey?: string | null;
    /** Keep the health counts in `ephemeral.db`, like the server. */
    persist?: boolean;
    onFrozen?: (frozen: FrozenRollout) => void;
  } = {},
) {
  const clock = new FakeClock(START);
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const storage = openStorage(":memory:");
  const s3 = FakeS3Server.start(clock, {
    bucket: "app-bundles",
    region: "us-east-1",
    accessKeyId: "bundles",
    secretAccessKey: "bundles-secret",
  });
  const objects = new S3ObjectStorage(s3.config, clock);
  const bundles = new BundleService({
    store: new BundleStore(storage.main),
    storage: objects,
    clock,
    logger,
    publicKey: options.publicKey === null ? undefined : publicKey,
    ...(options.persist && {
      healthStore: new SqliteHealthStore(storage.ephemeral),
    }),
    ...(options.onFrozen && { onFrozen: options.onFrozen }),
  });
  const github = await FakeGithub.create(clock);
  const app = createApp({
    logger,
    deploy: { state: new DeployState(), games: () => [] },
    ci: testCiAuth(github, { db: storage.main, clock }),
    api: { clock, bundles },
  });
  let release$: Promise<string> | undefined;
  /** One release credential for the whole test. */
  const credential = () =>
    release$ ??= ciBearer(app.handler, github, "release");

  /** Puts a signed zip in the bucket, like the CI upload step. */
  function upload(
    bundleId: string,
    over: { key?: string; tamper?: boolean } = {},
  ): { bytes: Uint8Array; sha256: string; signature: string } {
    const bytes = new TextEncoder().encode(`zip of ${bundleId}`);
    s3.put(bundleKey(bundleId), bytes);
    return {
      bytes,
      sha256: sha256Hex(bytes),
      signature: sign(bytes, over.key ?? privateKey),
    };
  }

  /** Uploads and releases a bundle. */
  async function release(
    bundleId: string,
    over: Partial<BundleRelease> = {},
  ) {
    const uploaded = upload(bundleId);
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    return await bundles.release({
      bundleId,
      sha256: uploaded.sha256,
      signature: uploaded.signature,
      requiresNative: COMPATIBLE,
      minServerApi: 1,
      tag: `web-v${bundleId}`,
      commit: "abcdef1",
      channel: "production",
      rolloutPercent: 100,
      ...over,
    });
  }

  const admin = async (
    method: string,
    path: string,
    body?: unknown,
    token: string | null | undefined = undefined,
  ) =>
    app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          ...(token === null ? {} : {
            authorization: `Bearer ${token ?? await credential()}`,
          }),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );

  const manifest = (query: Record<string, string>) =>
    app.handler(
      new Request(
        `http://localhost/v1/app/bundle?${new URLSearchParams({
          platform: "ios",
          native: "5",
          bridge: "1.0",
          device: "device-1",
          channel: "production",
          ...query,
        })}`,
      ),
    );

  async function close() {
    await s3.close();
    objects.close();
    storage.close();
  }
  return {
    clock,
    lines,
    logger,
    storage,
    objects,
    bundles,
    app,
    s3,
    upload,
    release,
    admin,
    manifest,
    close,
  };
}

Deno.test("the manifest offers the newest compatible bundle with a working download URL", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2");
    const response = await t.manifest({});
    assertEquals(response.status, 200);
    // The shell's web view is another origin.
    assertEquals(response.headers.get("access-control-allow-origin"), "*");
    const offer = await response.json();
    assertEquals(offer.bundleId, "b2");
    assertEquals(offer.requiresNative, COMPATIBLE);
    assertEquals(offer.rolloutPercent, 100);
    assertEquals(offer.sha256.length, 64);
    // The URL is presigned for the bundle's own key.
    const download = await fetch(offer.url);
    const bytes = new Uint8Array(await download.arrayBuffer());
    assertEquals(sha256Hex(bytes), offer.sha256);
    assertEquals(
      new URL(offer.url).pathname,
      "/app-bundles/bundles/b2/bundle.zip",
    );
  } finally {
    await t.close();
  }
});

Deno.test("nothing on the channel is 204, and so is the web platform", async () => {
  const t = await setup();
  try {
    const empty = await t.manifest({});
    assertEquals(empty.status, 204);
    assertEquals(empty.headers.get("access-control-allow-origin"), "*");
    await t.release("b1");
    const web = await t.manifest({ platform: "web", native: "0" });
    assertEquals(web.status, 204);
    assertEquals(await web.text(), "");
    // Another channel has nothing.
    assertEquals((await t.manifest({ channel: "beta" })).status, 204);
  } finally {
    await t.close();
  }
});

Deno.test("the manifest filters by bridge major and minor and native build", async () => {
  const t = await setup();
  try {
    await t.release("old");
    await t.release("minor", {
      requiresNative: { bridgeMajor: 1, minBridgeMinor: 5, minBuild: 1 },
    });
    await t.release("major", {
      requiresNative: { bridgeMajor: 2, minBridgeMinor: 0, minBuild: 1 },
    });
    await t.release("build", {
      requiresNative: { bridgeMajor: 1, minBridgeMinor: 0, minBuild: 9 },
    });
    await t.release("api", { minServerApi: 99 });
    const id = async (query: Record<string, string>) => {
      const response = await t.manifest(query);
      return response.status === 204 ? null : (await response.json()).bundleId;
    };
    // The shell has bridge 1.0 and build 5: only the oldest fits.
    assertEquals(await id({}), "old");
    // A newer minor takes the bundle that needs it, but never the major one.
    assertEquals(await id({ bridge: "1.5" }), "minor");
    // A newer build takes the one that needs build 9.
    assertEquals(await id({ native: "9", bridge: "1.0" }), "build");
    // Bridge major 2 gets only the major-2 bundle.
    assertEquals(await id({ bridge: "2.0" }), "major");
    // Bridge major 3 gets nothing.
    assertEquals(await id({ bridge: "3.0" }), null);
  } finally {
    await t.close();
  }
});

Deno.test("excluded bundles are skipped and the next one is offered", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2");
    await t.release("b3");
    const id = async (exclude: string) => {
      const response = await t.manifest({ exclude });
      return response.status === 204 ? null : (await response.json()).bundleId;
    };
    assertEquals(await id("b3"), "b2");
    assertEquals(await id("b3,b2"), "b1");
    assertEquals(await id("b3,b2,b1"), null);
  } finally {
    await t.close();
  }
});

Deno.test("rollout percentage hashes the device with the bundle id", async () => {
  const t = await setup();
  try {
    await t.release("base");
    await t.release("new", { rolloutPercent: 30 });
    let offered = 0;
    const devices = 400;
    for (let i = 0; i < devices; i++) {
      const device = `device-${i}`;
      const response = await t.manifest({ device });
      const offer = await response.json();
      // Every device gets something: the new bundle or the base one.
      assertEquals(
        offer.bundleId,
        inRollout(device, "new", 30) ? "new" : "base",
      );
      if (offer.bundleId === "new") offered++;
    }
    assert(offered > devices * 0.2 && offered < devices * 0.4, `${offered}`);
    // The same device gets the same answer again.
    const again = await (await t.manifest({ device: "device-7" })).json();
    assertEquals(
      again.bundleId,
      inRollout("device-7", "new", 30) ? "new" : "base",
    );
    // 0% offers it to nobody, 100% to everybody.
    assertEquals(inRollout("x", "new", 0), false);
    assertEquals(inRollout("x", "new", 100), true);
  } finally {
    await t.close();
  }
});

Deno.test("a release checks the bytes: hash, signature and presence", async () => {
  const t = await setup();
  try {
    const good = t.upload("b1");
    const base = {
      bundleId: "b1",
      sha256: good.sha256,
      signature: good.signature,
      requiresNative: COMPATIBLE,
      minServerApi: 1,
      tag: "web-v1",
      commit: "abcdef1",
      channel: "production",
      rolloutPercent: 10,
    } as const;
    const code = async (input: BundleRelease) => {
      try {
        await t.bundles.release(input);
        return "ok";
      } catch (error) {
        if (error instanceof BundleError) return error.code;
        throw error;
      }
    };
    assertEquals(
      await code({ ...base, bundleId: "missing" }),
      "bundle.object_missing",
    );
    assertEquals(
      await code({ ...base, sha256: "0".repeat(64) }),
      "bundle.sha_mismatch",
    );
    // Signed with another key than the one the api trusts.
    const other = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    assertEquals(
      await code({ ...base, signature: sign(good.bytes, other.privateKey) }),
      "bundle.signature_invalid",
    );
    // Nothing was recorded by the failures.
    assertEquals(t.bundles.list("production").length, 0);
    assertEquals(await code(base), "ok");
    // A retry of the CI job changes nothing.
    const again = await t.bundles.release({ ...base, rolloutPercent: 50 });
    assertEquals(again.created, false);
    assertEquals(again.entry.rolloutPercent, 10);
    // The same id with other bytes is refused.
    assertEquals(
      await code({ ...base, sha256: "1".repeat(64) }),
      "bundle.id_conflict",
    );
  } finally {
    await t.close();
  }
});

Deno.test("without a configured public key the signature is not checked", async () => {
  const t = await setup({ publicKey: null });
  try {
    const uploaded = t.upload("b1");
    await t.bundles.release({
      bundleId: "b1",
      sha256: uploaded.sha256,
      signature: "not-a-signature",
      requiresNative: COMPATIBLE,
      minServerApi: 1,
      tag: "web-v1",
      commit: "abcdef1",
      channel: "internal",
      rolloutPercent: 100,
    });
    assertEquals(t.bundles.list("internal").length, 1);
  } finally {
    await t.close();
  }
});

Deno.test("the release routes need a release credential and release over HTTP", async () => {
  const t = await setup();
  try {
    const uploaded = t.upload("b1");
    const body = {
      bundleId: "b1",
      sha256: uploaded.sha256,
      signature: uploaded.signature,
      requiresNative: COMPATIBLE,
      minServerApi: 1,
      tag: "web-v1",
      commit: "abcdef1",
      channel: "beta",
      rolloutPercent: 5,
    };
    assertEquals(
      (await t.admin("POST", "/admin/app/bundles", body, null)).status,
      401,
    );
    assertEquals(
      (await t.admin(
        "POST",
        "/admin/app/bundles",
        body,
        "jlci.cit_AAAAAAAAAAAAAAAAAAAAAA.wrong",
      )).status,
      401,
    );
    assertEquals(
      (await t.admin("POST", "/admin/app/bundles", { nope: 1 })).status,
      422,
    );
    const created = await t.admin("POST", "/admin/app/bundles", body);
    assertEquals(created.status, 200);
    const createdBody = await created.json();
    assertEquals(createdBody.created, true);
    assertEquals(createdBody.entry.rolloutPercent, 5);
    const again = await t.admin("POST", "/admin/app/bundles", body);
    assertEquals(again.status, 200);
    assertEquals((await again.json()).created, false);
    const missing = await t.admin("POST", "/admin/app/bundles", {
      ...body,
      bundleId: "nope",
    });
    assertEquals(missing.status, 422);
    assertEquals((await missing.json()).code, "bundle.object_missing");

    const list = await (await t.admin("GET", "/admin/app/channels/beta"))
      .json();
    assertEquals(list.entries.length, 1);
    assertEquals(list.entries[0].bundleId, "b1");
    assertEquals(list.entries[0].frozen, null);
    assertEquals(
      (await t.admin("GET", "/admin/app/channels/nope")).status,
      422,
    );
  } finally {
    await t.close();
  }
});

Deno.test("rollout changes, freeze and resume, and a frozen rollout can only narrow", async () => {
  const t = await setup();
  try {
    await t.release("b1", { rolloutPercent: 10 });
    const path = "/admin/app/channels/production/b1";
    const set = async (rolloutPercent: number) =>
      await t.admin("PUT", `${path}/rollout`, { rolloutPercent });
    assertEquals((await set(40)).status, 200);
    assertEquals((await set(101)).status, 422);

    const frozen = await t.admin("POST", `${path}/freeze`, { reason: "test" });
    assertEquals((await frozen.json()).frozen.reason, "test");
    // Widening is refused, narrowing is not.
    const widen = await set(60);
    assertEquals(widen.status, 409);
    assertEquals((await widen.json()).code, "bundle.frozen");
    assertEquals((await set(20)).status, 200);

    const resumed = await (await t.admin("POST", `${path}/resume`)).json();
    assertEquals(resumed.frozen, null);
    assertEquals(resumed.rolloutPercent, 20);
    assertEquals((await set(60)).status, 200);

    assertEquals(
      (await t.admin("PUT", "/admin/app/channels/production/zz/rollout", {
        rolloutPercent: 1,
      })).status,
      404,
    );
  } finally {
    await t.close();
  }
});

Deno.test("withdrawing the newest bundle moves the pointer back to the one before", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2");
    assertEquals((await (await t.manifest({})).json()).bundleId, "b2");
    const response = await t.admin(
      "DELETE",
      "/admin/app/channels/production/b2",
    );
    assertEquals(response.status, 200);
    assertEquals((await (await t.manifest({})).json()).bundleId, "b1");
    assertEquals(
      (await t.admin("DELETE", "/admin/app/channels/production/b2")).status,
      404,
    );
  } finally {
    await t.close();
  }
});

// ---- Release health ----

const FINGERPRINT = "0123456789abcdef";

function observe(
  t: Awaited<ReturnType<typeof setup>>,
  bundleId: string,
  count: number,
  fingerprint = FINGERPRINT,
  isNew = true,
) {
  t.bundles.observeError({
    fingerprint,
    bundleId,
    count,
    isNew,
    now: t.clock.now(),
  });
}

const entryOf = (t: Awaited<ReturnType<typeof setup>>, id: string) =>
  t.bundles.list("production").find((e) => e.entry.bundle.bundleId === id)!
    .entry;

Deno.test("a spike of a new fingerprint in the new bundle freezes its rollout", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    observe(t, "b2", 10);
    assertEquals(entryOf(t, "b2").frozenAt, null);
    t.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    observe(t, "b2", 12, FINGERPRINT, false);
    const frozen = entryOf(t, "b2");
    assertNotEquals(frozen.frozenAt, null);
    assertEquals(frozen.rolloutPercent, 10);
    assert(frozen.frozenReason?.includes(FINGERPRINT));
    // The rollout stays at 10% and cannot be widened.
    try {
      t.bundles.setRollout("production", "b2", 50);
      throw new Error("widened");
    } catch (error) {
      assert(error instanceof BundleError);
      assertEquals(error.code, "bundle.frozen");
    }
    // The previous bundle is untouched.
    assertEquals(entryOf(t, "b1").frozenAt, null);
    const line = t.lines.find((l) => l["event"] === "bundle.rollout_frozen");
    assertEquals(line?.["bundleId"], "b2");
    assertEquals(line?.["fingerprint"], FINGERPRINT);
  } finally {
    await t.close();
  }
});

Deno.test("fingerprints that are not new, or are quiet, do not freeze", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    // Not new in b2: the same bug b1 already had.
    observe(t, "b2", 500, "aaaaaaaaaaaaaaaa", false);
    // New but quiet.
    observe(t, "b2", 5, "bbbbbbbbbbbbbbbb");
    observe(t, "b2", 5, "cccccccccccccccc");
    observe(t, "b2", 5, "dddddddddddddddd");
    assertEquals(entryOf(t, "b2").frozenAt, null);
    // The same quiet reports an hour apart do not add up.
    t.clock.advance(Temporal.Duration.from({ hours: 2 }));
    observe(t, "b2", 5, "bbbbbbbbbbbbbbbb", false);
    assertEquals(entryOf(t, "b2").frozenAt, null);
  } finally {
    await t.close();
  }
});

Deno.test("a new bundle that is as noisy as the previous one was is not a spike", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    // b1 had 100 reports from its new fingerprints in its first hour.
    observe(t, "b1", 30, "1111111111111111");
    observe(t, "b1", 30, "2222222222222222");
    observe(t, "b1", 40, "3333333333333333");
    // The first bundle was frozen by those, which is fine: resume it.
    t.clock.advance(Temporal.Duration.from({ hours: 3 }));
    await t.release("b2", { rolloutPercent: 10 });
    // 90 events across fingerprints, below three times 100.
    observe(t, "b2", 30, "4444444444444444");
    observe(t, "b2", 30, "5555555555555555");
    observe(t, "b2", 30, "6666666666666666");
    assertEquals(entryOf(t, "b2").frozenAt, null);
    // More than three times the baseline does freeze it.
    observe(t, "b2", 250, "7777777777777777");
    assertNotEquals(entryOf(t, "b2").frozenAt, null);
  } finally {
    await t.close();
  }
});

Deno.test("only young bundles are watched", async () => {
  const t = await setup();
  try {
    await t.release("b1", { rolloutPercent: 100 });
    t.clock.advance(Temporal.Duration.from({ hours: 25 }));
    observe(t, "b1", 100);
    assertEquals(entryOf(t, "b1").frozenAt, null);
  } finally {
    await t.close();
  }
});

Deno.test("reports that arrive over HTTP reach the health check", async () => {
  const t = await setup();
  try {
    await t.release("web-abc123");
    const report = {
      kind: "js_error",
      platform: "ios",
      release: {
        bundleId: "web-abc123",
        nativeBuild: 5,
        bridge: { major: 1, minor: 0 },
      },
      os: "iOS 26.3",
      device: { modelClass: "phone" },
      occurredAt: t.clock.now().toString({ fractionalSecondDigits: 3 }),
      name: "TypeError",
      message: "x is undefined",
      frames: [{
        file: "https://app.example/assets/index-1.js",
        line: 1,
        col: 11,
        fn: "a",
      }],
      breadcrumbs: [],
      count: 25,
    };
    const response = await t.app.handler(
      new Request("http://localhost/v1/telemetry/errors", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "0198d2c4-7e1a-7000-8000-000000000001",
        },
        body: JSON.stringify({ deviceId: "device-0001", reports: [report] }),
      }),
    );
    assertEquals(response.status, 202);
    assertNotEquals(entryOf(t, "web-abc123").frozenAt, null);
  } finally {
    await t.close();
  }
});

const sessionsOf = (t: Awaited<ReturnType<typeof setup>>, id: string) =>
  t.bundles.list("production").find((e) => e.entry.bundle.bundleId === id)!
    .health.sessions;

Deno.test("a manifest request that names a released bundle is one session of it", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2");
    for (let i = 0; i < 3; i++) await t.manifest({ current: "b1" });
    await t.manifest({ current: "never-released" });
    await t.manifest({});
    // The Website is the web release: no session of a bundle.
    await t.manifest({ platform: "web", current: "b2" });
    assertEquals(sessionsOf(t, "b1"), 3);
    assertEquals(sessionsOf(t, "b2"), 0);
    // A malformed id is refused before it is counted.
    assertEquals((await t.manifest({ current: "a b" })).status, 422);
    // Sessions count for the window.
    t.clock.advance(Temporal.Duration.from({ minutes: 61 }));
    assertEquals(sessionsOf(t, "b1"), 0);
  } finally {
    await t.close();
  }
});

Deno.test("reports that make up 1% of the sessions freeze the rollout, below 20 an hour", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    for (let i = 0; i < 600; i++) {
      t.bundles.health.recordSession("b2", t.clock.now());
    }
    // 5 reports are under 1% of 600 sessions.
    observe(t, "b2", 5);
    assertEquals(entryOf(t, "b2").frozenAt, null);
    observe(t, "b2", 1, FINGERPRINT, false);
    const frozen = entryOf(t, "b2");
    assertNotEquals(frozen.frozenAt, null);
    assert(frozen.frozenReason?.includes("600 sessions"));
    const line = t.lines.find((l) => l["event"] === "bundle.rollout_frozen");
    assertEquals(line?.["rule"], "sessions");
    assertEquals(line?.["sessions"], 600);
  } finally {
    await t.close();
  }
});

Deno.test("a few sessions, or the rule without reports to back it, do not freeze", async () => {
  const t = await setup();
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    // 1% of 10 sessions is a tenth of a report, but 4 reports is a fluke.
    for (let i = 0; i < 10; i++) {
      t.bundles.health.recordSession("b2", t.clock.now());
    }
    observe(t, "b2", 4);
    assertEquals(entryOf(t, "b2").frozenAt, null);
    // Without any session counted the share rule does not apply at all.
    await t.release("b3", { rolloutPercent: 10 });
    observe(t, "b3", 19, "eeeeeeeeeeeeeeee");
    assertEquals(entryOf(t, "b3").frozenAt, null);
  } finally {
    await t.close();
  }
});

Deno.test("the counts survive a restart of the api", async () => {
  const t = await setup({ persist: true });
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    observe(t, "b2", 12);
    for (let i = 0; i < 7; i++) {
      t.bundles.health.recordSession("b2", t.clock.now());
    }
    assertEquals(entryOf(t, "b2").frozenAt, null);

    // A new process on the same databases.
    const restarted = new BundleService({
      store: new BundleStore(t.storage.main),
      storage: t.objects,
      clock: t.clock,
      logger: t.logger,
      healthStore: new SqliteHealthStore(t.storage.ephemeral),
    });
    assertEquals(
      restarted.list("production").find((e) =>
        e.entry.bundle.bundleId === "b2"
      )!.health,
      {
        bundleId: "b2",
        newFingerprints: 1,
        events: 12,
        firstWindowEvents: 12,
        sessions: 7,
      },
    );
    // 12 before and 12 after the restart are 20 or more in the hour.
    t.clock.advance(Temporal.Duration.from({ minutes: 10 }));
    restarted.observeError({
      fingerprint: FINGERPRINT,
      bundleId: "b2",
      count: 12,
      isNew: false,
      now: t.clock.now(),
    });
    assertNotEquals(
      restarted.list("production").find((e) =>
        e.entry.bundle.bundleId === "b2"
      )!.entry.frozenAt,
      null,
    );
  } finally {
    await t.close();
  }
});

Deno.test("counts that nothing looks at any more are purged", async () => {
  const t = await setup({ persist: true });
  try {
    await t.release("b1");
    observe(t, "b1", 3);
    t.bundles.health.recordSession("b1", t.clock.now());
    assertEquals(t.bundles.purgeHealth(), 0);
    // The first window of b1 stays: it is the baseline of the next bundle.
    t.clock.advance(Temporal.Duration.from({ hours: 3 }));
    assertEquals(t.bundles.purgeHealth(), 2);
    assertEquals(
      t.bundles.list("production")[0]!.health,
      {
        bundleId: "b1",
        newFingerprints: 1,
        events: 0,
        firstWindowEvents: 3,
        sessions: 0,
      },
    );
  } finally {
    await t.close();
  }
});

Deno.test("a freeze is reported to the hook once, and a failing hook does not undo it", async () => {
  const frozen: FrozenRollout[] = [];
  let fail = false;
  const t = await setup({
    onFrozen: (f) => {
      frozen.push(f);
      if (fail) throw new Error("push is down");
    },
  });
  try {
    await t.release("b1");
    await t.release("b2", { rolloutPercent: 10 });
    observe(t, "b2", 25);
    assertEquals(frozen.length, 1);
    assertEquals(frozen[0]!.channel, "production");
    assertEquals(frozen[0]!.spike.bundleId, "b2");
    assertEquals(frozen[0]!.spike.fingerprint, FINGERPRINT);
    // Later reports of a frozen rollout do not alert again.
    observe(t, "b2", 25, FINGERPRINT, false);
    assertEquals(frozen.length, 1);

    fail = true;
    await t.release("b3", { rolloutPercent: 10 });
    observe(t, "b3", 400, "ffffffffffffffff");
    assertEquals(frozen.length, 2);
    assertNotEquals(entryOf(t, "b3").frozenAt, null);
    assert(t.lines.some((l) => l["event"] === "bundle.freeze_alert_failed"));
  } finally {
    await t.close();
  }
});
