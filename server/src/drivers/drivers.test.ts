import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { FakeClock, systemClock } from "@jetlag/time";
import { ConfigError, parseConfig } from "../config.ts";
import { Logger } from "../log.ts";
import {
  type BlobStore,
  BrevoMailer,
  createClock,
  createDrivers,
  createPushProvider,
  FsBlobStore,
  InvalidBlobKeyError,
  JoseIdentityProvider,
  LocalPushProvider,
  MemoryBlobStore,
  MemoryMailer,
  RecordingPushProvider,
  RoutingPushProvider,
  S3BlobStore,
  SmtpMailer,
} from "./mod.ts";
import { FakeS3Server } from "./s3-testing.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

async function blobStoreSuite(store: BlobStore) {
  assertEquals(await store.get("a/b.txt"), null);
  assertEquals(await store.head("a/b.txt"), null);

  const meta = await store.put("a/b.txt", bytes("hello world"), {
    contentType: "text/plain",
  });
  assertEquals(meta, { key: "a/b.txt", size: 11, contentType: "text/plain" });
  assertEquals(await store.head("a/b.txt"), meta);

  const blob = await store.get("a/b.txt");
  assertEquals(blob && text(blob.bytes), "hello world");
  assertEquals(blob?.contentType, "text/plain");

  const part = await store.get("a/b.txt", { offset: 6, length: 5 });
  assertEquals(part && text(part.bytes), "world");
  assertEquals(part?.size, 11);

  await store.put("a/c.bin", bytes("x"));
  await store.put("z.bin", bytes("y"));
  assertEquals(
    (await store.head("a/c.bin"))?.contentType,
    "application/octet-stream",
  );
  assertEquals((await store.list("a/")).map((m) => m.key), [
    "a/b.txt",
    "a/c.bin",
  ]);
  assertEquals((await store.list()).map((m) => m.key), [
    "a/b.txt",
    "a/c.bin",
    "z.bin",
  ]);

  await store.put("a/b.txt", bytes("new"));
  assertEquals(text((await store.get("a/b.txt"))!.bytes), "new");

  await store.delete("a/b.txt");
  assertEquals(await store.get("a/b.txt"), null);
  await store.delete("a/b.txt");

  for (const key of ["", "../x", "a/../x", "/abs", "a//b", "a\\b", "a/./b"]) {
    await assertRejects(() => store.put(key, bytes("x")), InvalidBlobKeyError);
    await assertRejects(() => store.get(key), InvalidBlobKeyError);
  }
}

Deno.test("MemoryBlobStore", async () => {
  await blobStoreSuite(new MemoryBlobStore());
});

Deno.test("MemoryBlobStore copies bytes on put", async () => {
  const store = new MemoryBlobStore();
  const input = bytes("abc");
  await store.put("k", input);
  input[0] = 0;
  assertEquals(text((await store.get("k"))!.bytes), "abc");
});

Deno.test("FsBlobStore", async () => {
  const dir = await Deno.makeTempDir({ prefix: "jetlag-blob-" });
  try {
    await blobStoreSuite(new FsBlobStore(dir));
    // Nothing was written outside the root.
    const names: string[] = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names.sort(), ["a", "z.bin", "z.bin.meta"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("FsBlobStore refuses sidecar keys", async () => {
  const dir = await Deno.makeTempDir({ prefix: "jetlag-blob-" });
  try {
    await assertRejects(
      () => new FsBlobStore(dir).put("x.meta", bytes("x")),
      InvalidBlobKeyError,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("MemoryMailer records messages with the clock's time", async () => {
  const clock = new FakeClock(Temporal.Instant.from("2026-02-03T04:05:06Z"));
  const mailer = new MemoryMailer(() => clock.now());
  const first = await mailer.send({
    to: "a@example.com",
    subject: "S",
    text: "T",
  });
  clock.advance(Temporal.Duration.from({ seconds: 5 }));
  const second = await mailer.send({
    to: "b@example.com",
    subject: "S2",
    text: "T2",
    html: "<p>T2</p>",
  });
  assertEquals(first.id, "mail-1");
  assertEquals(second.id, "mail-2");
  assertEquals(mailer.sent.map((m) => m.to), [
    "a@example.com",
    "b@example.com",
  ]);
  assertEquals(mailer.sent[1].sentAt.toString(), "2026-02-03T04:05:11Z");
  assertEquals(mailer.sent[1].html, "<p>T2</p>");
});

Deno.test("RecordingPushProvider records pushes and reports delivered", async () => {
  const clock = new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z"));
  const push = new RecordingPushProvider(() => clock.now());
  const result = await push.send(
    { platform: "ios", token: "tok" },
    {
      title: "T",
      body: "B",
      urgency: "high",
      collapseId: "q1",
      ttl: Temporal.Duration.from({ minutes: 5 }),
    },
  );
  assertEquals(result, { status: "delivered" });
  assertEquals(push.sent.length, 1);
  assertEquals(push.sent[0].target, { platform: "ios", token: "tok" });
  assertEquals(push.sent[0].message.collapseId, "q1");
  assertEquals(push.sent[0].message.ttl?.toString(), "PT5M");
  assertEquals(push.sent[0].sentAt.toString(), clock.now().toString());
});

Deno.test("FakeClock is controllable and systemClock moves", () => {
  const clock = new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z"));
  assertEquals(clock.now().toString(), "2026-01-01T00:00:00Z");
  clock.advance(Temporal.Duration.from({ hours: 2, minutes: 10 }));
  assertEquals(clock.now().toString(), "2026-01-01T02:10:00Z");
  clock.set(Temporal.Instant.from("2027-01-01T00:00:00Z"));
  assertEquals(clock.now().toString(), "2027-01-01T00:00:00Z");

  const a = systemClock.now();
  assertEquals(a instanceof Temporal.Instant, true);
  assertEquals(
    Temporal.Instant.compare(a, Temporal.Instant.from("2026-01-01T00:00:00Z")),
    1,
  );
});

Deno.test("createDrivers builds local drivers from config", () => {
  const config = parseConfig({ APP_ENV: "test", CLOCK: "sim" });
  const clock = createClock(config);
  assertEquals(clock instanceof FakeClock, true);
  const drivers = createDrivers(config, clock);
  assertEquals(drivers.blob instanceof MemoryBlobStore, true);
  assertEquals(drivers.mailer instanceof MemoryMailer, true);
  assertEquals(drivers.push instanceof RecordingPushProvider, true);
  assertEquals(drivers.identity instanceof JoseIdentityProvider, true);
  assertEquals(
    createClock(parseConfig({ APP_ENV: "test" })) === systemClock,
    true,
  );
});

Deno.test("MAIL=mailpit builds the SMTP mailer", () => {
  const config = parseConfig({ APP_ENV: "local", MAIL: "mailpit" });
  const drivers = createDrivers(config, systemClock);
  assertEquals(drivers.mailer instanceof SmtpMailer, true);
});

Deno.test("MAIL=brevo builds the Brevo mailer", () => {
  const config = parseConfig({
    APP_ENV: "staging",
    IDP: "real",
    PUSH: "sandbox",
    MAIL: "brevo",
    BLOB: "fs",
    BREVO_API_KEY: "xkeysib-0000000000000000-AAAAAAAAAAAAAAAA",
    MAIL_FROM: "noreply@mail.jetlag.example",
  });
  assertEquals(
    createDrivers(config, systemClock).mailer instanceof BrevoMailer,
    true,
  );
});

Deno.test("BLOB=s3 is an S3BlobStore over the S3_* bucket", async () => {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  const server = FakeS3Server.start(clock, {
    bucket: "media",
    region: "us-east-1",
    accessKeyId: "media-access",
    secretAccessKey: "media-secret",
  });
  try {
    const config = parseConfig({
      APP_ENV: "staging",
      IDP: "real",
      PUSH: "sandbox",
      MAIL: "brevo",
      BREVO_API_KEY: "xkeysib-0000000000000000-AAAAAAAAAAAAAAAA",
      MAIL_FROM: "noreply@mail.jetlag.example",
      BLOB: "s3",
      S3_ENDPOINT: server.config.endpoint,
      S3_BUCKET: "media",
      S3_REGION: "us-east-1",
      S3_ACCESS_KEY_ID: "media-access",
      S3_SECRET_ACCESS_KEY: "media-secret",
    });
    const { blob } = createDrivers(config, clock);
    assertEquals(blob instanceof S3BlobStore, true);
    assertEquals(await blob.get("a/b.txt"), null);
    await blob.put("a/b.txt", bytes("hello world"), {
      contentType: "text/plain",
    });
    await blob.put("a/c.bin", bytes("x"));
    await blob.put("z.bin", bytes("y"));
    assertEquals(text((await blob.get("a/b.txt"))!.bytes), "hello world");
    assertEquals(
      text((await blob.get("a/b.txt", { offset: 6, length: 5 }))!.bytes),
      "world",
    );
    assertEquals((await blob.head("a/b.txt"))?.size, 11);
    assertEquals((await blob.list("a/")).map((m) => m.key), [
      "a/b.txt",
      "a/c.bin",
    ]);
    await blob.delete("a/b.txt");
    assertEquals(await blob.get("a/b.txt"), null);
    await assertRejects(
      () => blob.put("../x", bytes("x")),
      InvalidBlobKeyError,
    );
    const url = await (blob as S3BlobStore).presignGet("a/b.txt", {
      expires: Temporal.Duration.from({ minutes: 5 }),
    });
    assertEquals(new URL(url.url).pathname, "/media/a/b.txt");
  } finally {
    await server.close();
  }
});

Deno.test("BLOB=s3 without the S3_* variables fails with each one named", () => {
  const env = {
    APP_ENV: "production",
    IDP: "real",
    PUSH: "real",
    MAIL: "brevo",
    BREVO_API_KEY: "xkeysib-0000000000000000-AAAAAAAAAAAAAAAA",
    MAIL_FROM: "noreply@mail.jetlag.example",
    BLOB: "s3",
  };
  const error = assertThrows(() => parseConfig(env), ConfigError);
  assertEquals(
    error.issues.map((i) => [i.variable, i.message]),
    [
      ["S3_ENDPOINT", "required when BLOB=s3"],
      ["S3_ACCESS_KEY_ID", "required when BLOB=s3"],
      ["S3_SECRET_ACCESS_KEY", "required when BLOB=s3"],
    ],
  );
  const partial = assertThrows(
    () => parseConfig({ ...env, S3_ENDPOINT: "https://storage.example" }),
    ConfigError,
  );
  assertEquals(partial.issues.map((i) => i.variable), ["S3_ACCESS_KEY_ID"]);
  assertEquals(parseConfig({ APP_ENV: "local", BLOB: "fs" }).s3, undefined);
});

Deno.test("PUSH=local outside tests delivers to simulators, not just records", () => {
  const config = parseConfig({ APP_ENV: "local" });
  assertEquals(
    createDrivers(config, systemClock).push instanceof LocalPushProvider,
    true,
  );
});

const pushBase = {
  APP_ENV: "production",
  IDP: "real",
  PUSH: "real",
  MAIL: "brevo",
  BREVO_API_KEY: "xkeysib-0000000000000000-AAAAAAAAAAAAAAAA",
  MAIL_FROM: "noreply@mail.jetlag.example",
  BLOB: "s3",
  S3_ENDPOINT: "https://storage.example",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "secret",
};
const pushVapid = {
  VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  VAPID_SUBJECT: "mailto:ops@jetlag.example",
};
const pushMessage = { title: "t", body: "b", urgency: "normal" } as const;
const pushTargets = [
  { platform: "ios", token: "t", bundleId: "b" },
  { platform: "android", token: "t", bundleId: "b" },
  { platform: "web", token: "https://x.example" },
] as const;

function warnLog() {
  const lines: Record<string, unknown>[] = [];
  const logger = new Logger({
    clock: systemClock,
    sink: (line) => lines.push(JSON.parse(line)),
  });
  return { logger, lines };
}

Deno.test("PUSH=sandbox routes to the providers it has credentials for", async () => {
  const config = parseConfig({
    ...pushBase,
    APP_ENV: "staging",
    PUSH: "sandbox",
    ...pushVapid,
  });
  const push = createPushProvider(config, () => systemClock.now());
  assertEquals(push instanceof RoutingPushProvider, true);
  // No APNs credentials, so iOS pushes are skipped.
  assertEquals(
    await push.send(pushTargets[0], pushMessage),
    { status: "disabled" },
  );
});

Deno.test("PUSH=real with no push credentials starts and skips every send", async () => {
  const config = parseConfig(pushBase);
  const { logger, lines } = warnLog();
  const drivers = createDrivers(config, systemClock, logger);
  for (const target of pushTargets) {
    assertEquals(await drivers.push.send(target, pushMessage), {
      status: "disabled",
    });
  }
  const warnings = lines.filter((l) => l.event === "push.provider_disabled");
  assertEquals(warnings.map((l) => [l.level, l.platform]), [
    ["warn", "ios"],
    ["warn", "android"],
    ["warn", "web"],
  ]);
  assertEquals(warnings[0]!.variables, [
    "APNS_KEY",
    "APNS_KEY_ID",
    "APNS_TEAM_ID",
  ]);
});

Deno.test("PUSH=real with one provider configured sends only to it", async () => {
  const config = parseConfig({ ...pushBase, ...pushVapid });
  const { logger, lines } = warnLog();
  const push = createPushProvider(config, () => systemClock.now(), logger);
  assertEquals(
    await push.send(pushTargets[0], pushMessage),
    { status: "disabled" },
  );
  assertEquals(
    await push.send(pushTargets[1], pushMessage),
    { status: "disabled" },
  );
  // The web provider is built, so it tries to send (an invalid endpoint fails).
  assertEquals(
    (await push.send(pushTargets[2], pushMessage)).status === "disabled",
    false,
  );
  assertEquals(
    lines.filter((l) => l.event === "push.provider_disabled").map((l) =>
      l.platform
    ),
    ["ios", "android"],
  );
});

Deno.test("a partly set push provider is a config error naming the variable", () => {
  const error = assertThrows(
    () => parseConfig({ ...pushBase, APNS_KEY: "pem", APNS_KEY_ID: "KEY1" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["APNS_TEAM_ID"]);
  const web = assertThrows(
    () => parseConfig({ ...pushBase, VAPID_PUBLIC_KEY: "pub" }),
    ConfigError,
  );
  assertEquals(web.issues.map((i) => i.variable), ["VAPID_PRIVATE_KEY"]);
});
