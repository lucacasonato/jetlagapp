import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { generateKeyPairSync } from "node:crypto";
import {
  type AdminClient,
  bundleIdOf,
  channelOf,
  channelOfTag,
  defaultRollout,
  freezeRollout,
  listChannel,
  packageBundle,
  percentOf,
  type PutStore,
  registerBundle,
  ReleaseError,
  requiresNativeOf,
  setRollout,
  sha256Hex,
  uploadBundle,
  verifyBundle,
  versionOfTag,
  withdrawBundle,
} from "./lib.ts";
import { BRIDGE_VERSION } from "../../../packages/bridge/src/version.ts";

const pair = () =>
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

Deno.test("tags give the version and the bundle id", () => {
  assertEquals(versionOfTag("web-v2026.12.1"), "2026.12.1");
  assertEquals(
    bundleIdOf("web-v2026.12.1", "0123456789abcdef0123"),
    "2026.12.1-0123456",
  );
  assertThrows(() => versionOfTag("app-v2026.12.1"), ReleaseError);
  assertThrows(() => versionOfTag("web-v"), ReleaseError);
  assertThrows(() => bundleIdOf("web-v1", "not-a-hash"), ReleaseError);
});

Deno.test("requiresNative is the bridge version the bundle was built with", () => {
  assertEquals(requiresNativeOf(7), {
    bridgeMajor: BRIDGE_VERSION.major,
    minBridgeMinor: BRIDGE_VERSION.minor,
    minBuild: 7,
  });
  assertThrows(() => requiresNativeOf(-1), ReleaseError);
});

Deno.test("package zips, signs and verifies against the apps' public key", async () => {
  const keys = pair();
  const dir = await Deno.makeTempDir();
  const out = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${dir}/index.html`, "<html></html>");
    await Deno.mkdir(`${dir}/assets`);
    await Deno.writeTextFile(`${dir}/assets/app.js`, "console.log(1)");
    const packaged = await packageBundle({
      dir,
      out,
      tag: "web-v2026.12.1",
      commit: "abcdef0123",
      minBuild: 3,
      privateKeyPem: keys.privateKey,
      publicKeyPem: keys.publicKey,
    });
    assertEquals(packaged.bundleId, "2026.12.1-abcdef0");
    assertEquals(packaged.requiresNative.minBuild, 3);
    const bytes = await Deno.readFile(`${out}/bundle.zip`);
    assertEquals(packaged.sha256, sha256Hex(bytes));
    assertEquals(packaged.size, bytes.byteLength);
    assert(verifyBundle(bytes, packaged.signature, keys.publicKey));
    // One flipped byte breaks the signature.
    bytes[10] ^= 0xff;
    assert(!verifyBundle(bytes, packaged.signature, keys.publicKey));
    // The zip has the files at its root.
    const listing = await new Deno.Command("unzip", {
      args: ["-Z1", `${out}/bundle.zip`],
      stdout: "piped",
    }).output();
    const names = new TextDecoder().decode(listing.stdout).split("\n").filter(
      Boolean,
    ).sort();
    assertEquals(names, ["assets/", "assets/app.js", "index.html"]);

    // A secret that is not the pair of the embedded key fails the release.
    await assertRejects(
      () =>
        packageBundle({
          dir,
          out,
          tag: "web-v2026.12.1",
          commit: "abcdef0123",
          minBuild: 3,
          privateKeyPem: keys.privateKey,
          publicKeyPem: pair().publicKey,
        }),
      ReleaseError,
      "does not verify",
    );
    // A broken key does not leak into the message.
    await assertRejects(
      () =>
        packageBundle({
          dir,
          out,
          tag: "web-v2026.12.1",
          commit: "abcdef0123",
          minBuild: 3,
          privateKeyPem: "not a key",
          publicKeyPem: keys.publicKey,
        }),
      ReleaseError,
      "could not sign",
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(out, { recursive: true });
  }
});

Deno.test("upload puts the zip and its metadata under the bundle id", async () => {
  const keys = pair();
  const dir = await Deno.makeTempDir();
  const out = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${dir}/index.html`, "x");
    const packaged = await packageBundle({
      dir,
      out,
      tag: "web-v1.0.0",
      commit: "abcdef0",
      minBuild: 1,
      privateKeyPem: keys.privateKey,
      publicKeyPem: keys.publicKey,
    });
    const puts: [string, number, string][] = [];
    const store: PutStore = {
      put(key, body, contentType) {
        puts.push([key, body.byteLength, contentType]);
        return Promise.resolve();
      },
    };
    await uploadBundle(out, store);
    assertEquals(puts.map((p) => [p[0], p[2]]), [
      [`bundles/${packaged.bundleId}/bundle.zip`, "application/zip"],
      [`bundles/${packaged.bundleId}/meta.json`, "application/json"],
    ]);
    assertEquals(puts[0]![1], packaged.size);
    // A zip that changed after packaging is not uploaded.
    await Deno.writeFile(`${out}/bundle.zip`, new Uint8Array([1, 2, 3]));
    await assertRejects(() => uploadBundle(out, store), ReleaseError);
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(out, { recursive: true });
  }
});

Deno.test("the admin client sends the token and reads the problem code", async () => {
  const calls: { method: string; url: string; auth: string; body: unknown }[] =
    [];
  let status = 200;
  const client: AdminClient = {
    url: "https://api.test/",
    token: "secret-token-0123456789",
    fetch: (input, init) => {
      calls.push({
        method: init?.method ?? "GET",
        url: String(input),
        auth: new Headers(init?.headers).get("authorization") ?? "",
        body: init?.body === undefined
          ? undefined
          : JSON.parse(String(init.body)),
      });
      return Promise.resolve(
        status === 200
          ? Response.json({
            created: true,
            entry: { rolloutPercent: 10 },
            entries: [],
          })
          : Response.json({ code: "bundle.frozen" }, { status }),
      );
    },
  };
  const packaged = {
    bundleId: "b1",
    sha256: "a".repeat(64),
    signature: "sig",
    size: 1,
    requiresNative: { bridgeMajor: 1, minBridgeMinor: 0, minBuild: 1 },
    minServerApi: 1,
    tag: "web-v1",
    commit: "abcdef0",
  };
  await registerBundle(client, packaged, "beta", 10);
  assertEquals(calls[0]!.url, "https://api.test/admin/app/bundles");
  assertEquals(calls[0]!.auth, "Bearer secret-token-0123456789");
  assertEquals((calls[0]!.body as { channel: string }).channel, "beta");
  assertEquals(
    (calls[0]!.body as { rolloutPercent: number }).rolloutPercent,
    10,
  );

  await listChannel(client, "production");
  assertEquals(calls[1]!.url, "https://api.test/admin/app/channels/production");
  await freezeRollout(client, "production", "b1", "why");
  assertEquals(calls[2]!.url.endsWith("/production/b1/freeze"), true);
  assertEquals(calls[2]!.body, { reason: "why" });
  await withdrawBundle(client, "production", "b1");
  assertEquals(calls[3]!.method, "DELETE");

  status = 409;
  await assertRejects(
    () => setRollout(client, "production", "b1", 50),
    ReleaseError,
    "409 bundle.frozen",
  );
});

Deno.test("channel and percentage arguments are checked", () => {
  assertEquals(channelOf("beta"), "beta");
  assertThrows(() => channelOf("nightly"), ReleaseError);
  assertEquals(percentOf("0"), 0);
  assertEquals(percentOf("100"), 100);
  assertThrows(() => percentOf("101"), ReleaseError);
  assertThrows(() => percentOf("1.5"), ReleaseError);
});

Deno.test("the tag decides the channel and the first rollout", () => {
  assertEquals(channelOfTag("web-v2026.12.1"), "production");
  assertEquals(channelOfTag("web-v2026.12.1-beta.2"), "beta");
  assertEquals(channelOfTag("web-v2026.12.1-internal.1"), "internal");
  assertEquals(defaultRollout("production"), 10);
  assertEquals(defaultRollout("beta"), 100);
});
