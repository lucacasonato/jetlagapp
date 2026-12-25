import { assertEquals, assertInstanceOf, assertThrows } from "@std/assert";
import { ConfigError, parseConfig } from "./config.ts";

const productionEnv = {
  APP_ENV: "production",
  IDP: "real",
  PUSH: "real",
  MAIL: "postmark",
  BLOB: "s3",
  POSTMARK_SERVER_TOKEN: "00000000-0000-4000-8000-000000000000",
  MAIL_FROM: "JetLag <noreply@mail.jetlag.example>",
};

Deno.test("local env falls back to local drivers", () => {
  const config = parseConfig({ APP_ENV: "local" });
  assertEquals(config.drivers, {
    idp: "dev",
    push: "local",
    mail: "memory",
    clock: "system",
    blob: "memory",
  });
  assertEquals(config.port, 8443);
  assertEquals(config.logLevel, "info");
});

Deno.test("production accepts production drivers", () => {
  const config = parseConfig({ ...productionEnv, PORT: "3000" });
  assertEquals(config.appEnv, "production");
  assertEquals(config.port, 3000);
  assertEquals(config.drivers.clock, "system");
});

Deno.test("production refuses each local driver with its own code", () => {
  const local = { IDP: "dev", PUSH: "local", MAIL: "mailpit", CLOCK: "sim" };
  for (const [variable, value] of Object.entries(local)) {
    const error = assertThrows(
      () => parseConfig({ ...productionEnv, [variable]: value }),
      ConfigError,
    );
    assertEquals(error.code, "config.local_driver_in_production");
    assertEquals(error.issues.length, 1);
    assertEquals(error.issues[0].variable, variable);
    assertEquals(error.issues[0].code, "config.local_driver_in_production");
  }
});

Deno.test("production refuses local blob and memory mail drivers", () => {
  for (
    const [variable, value] of [["BLOB", "fs"], ["BLOB", "memory"], [
      "MAIL",
      "memory",
    ]]
  ) {
    const error = assertThrows(
      () => parseConfig({ ...productionEnv, [variable]: value }),
      ConfigError,
    );
    assertEquals(error.code, "config.local_driver_in_production");
  }
});

Deno.test("production reports every local driver at once", () => {
  const error = assertThrows(
    () =>
      parseConfig({
        APP_ENV: "production",
        IDP: "dev",
        PUSH: "local",
        MAIL: "mailpit",
        CLOCK: "sim",
        BLOB: "fs",
      }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable).sort(), [
    "BLOB",
    "CLOCK",
    "IDP",
    "MAIL",
    "PUSH",
  ]);
});

Deno.test("production and staging require explicit drivers", () => {
  for (const appEnv of ["production", "staging"]) {
    const error = assertThrows(
      () => parseConfig({ APP_ENV: appEnv }),
      ConfigError,
    );
    assertEquals(error.code, "config.invalid");
    assertEquals(error.issues.map((i) => i.variable).sort(), [
      "BLOB",
      "IDP",
      "MAIL",
      "PUSH",
    ]);
  }
});

Deno.test("staging may use the sim clock", () => {
  const config = parseConfig({
    ...productionEnv,
    APP_ENV: "staging",
    CLOCK: "sim",
  });
  assertEquals(config.drivers.clock, "sim");
});

Deno.test("APP_ENV is required", () => {
  const error = assertThrows(() => parseConfig({}), ConfigError);
  assertEquals(error.code, "config.invalid");
  assertEquals(error.issues[0].variable, "APP_ENV");
});

Deno.test("invalid values are reported together", () => {
  const error = assertThrows(
    () =>
      parseConfig({
        APP_ENV: "local",
        PORT: "http",
        IDP: "nope",
        LOG_LEVEL: "loud",
      }),
    ConfigError,
  );
  assertEquals(error.code, "config.invalid");
  assertEquals(error.issues.map((i) => i.variable).sort(), [
    "IDP",
    "LOG_LEVEL",
    "PORT",
  ]);
  assertInstanceOf(error, Error);
});

Deno.test("empty variables count as unset", () => {
  const config = parseConfig({ APP_ENV: "local", PORT: "", IDP: "" });
  assertEquals(config.port, 8443);
  assertEquals(config.drivers.idp, "dev");
});

Deno.test("DATA_DIR defaults to .local/data", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).dataDir, ".local/data");
  assertEquals(
    parseConfig({ APP_ENV: "local", DATA_DIR: "/data" }).dataDir,
    "/data",
  );
});

Deno.test("otelEnabled follows OTEL_DENO", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).otelEnabled, false);
  assertEquals(
    parseConfig({ APP_ENV: "local", OTEL_DENO: "true" }).otelEnabled,
    true,
  );
});

Deno.test("TLS files and SMTP settings", () => {
  const plain = parseConfig({ APP_ENV: "local" });
  assertEquals(plain.tls, undefined);
  assertEquals(plain.smtp, { host: "localhost", port: 1025 });

  const config = parseConfig({
    APP_ENV: "local",
    TLS_CERT_FILE: "cert.pem",
    TLS_KEY_FILE: "key.pem",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "2525",
  });
  assertEquals(config.tls, { certFile: "cert.pem", keyFile: "key.pem" });
  assertEquals(config.smtp, { host: "127.0.0.1", port: 2525 });
});

Deno.test("TLS cert and key must be set together", () => {
  const error = assertThrows(
    () => parseConfig({ APP_ENV: "local", TLS_CERT_FILE: "cert.pem" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["TLS_KEY_FILE"]);
});

Deno.test("map pipeline URL and token are optional and set together", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).mapPipeline, undefined);
  const config = parseConfig({
    APP_ENV: "local",
    MAP_PIPELINE_URL: "http://localhost:8090/",
    MAP_PIPELINE_TOKEN: "0123456789abcdef",
  });
  assertEquals(config.mapPipeline, {
    url: "http://localhost:8090",
    token: "0123456789abcdef",
  });
  const error = assertThrows(
    () => parseConfig({ APP_ENV: "local", MAP_PIPELINE_URL: "http://x" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["MAP_PIPELINE_TOKEN"]);
  assertThrows(
    () =>
      parseConfig({
        APP_ENV: "local",
        MAP_PIPELINE_URL: "http://x",
        MAP_PIPELINE_TOKEN: "short",
      }),
    ConfigError,
  );
});

Deno.test("media worker URL and token are optional and set together", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).mediaWorker, undefined);
  const config = parseConfig({
    APP_ENV: "local",
    MEDIA_WORKER_URL: "http://media-worker.railway.internal:8080/",
    MEDIA_WORKER_TOKEN: "0123456789abcdef",
  });
  assertEquals(config.mediaWorker, {
    url: "http://media-worker.railway.internal:8080",
    token: "0123456789abcdef",
  });
  const error = assertThrows(
    () =>
      parseConfig({ APP_ENV: "local", MEDIA_WORKER_TOKEN: "0123456789abcdef" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["MEDIA_WORKER_URL"]);
});

Deno.test("the media bucket is optional and its credentials come together", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).s3, undefined);
  const config = parseConfig({
    APP_ENV: "local",
    S3_ENDPOINT: "https://localhost:9443/",
    S3_ACCESS_KEY_ID: "id",
    S3_SECRET_ACCESS_KEY: "secret",
    S3_CA_FILE: ".local/tls/rootCA.pem",
  });
  assertEquals(config.s3, {
    endpoint: "https://localhost:9443",
    bucket: "media",
    region: "us-east-1",
    accessKeyId: "id",
    secretAccessKey: "secret",
    addressing: "path",
    caFile: ".local/tls/rootCA.pem",
  });
  const maps = parseConfig({
    APP_ENV: "local",
    MAPS_S3_ENDPOINT: "https://storage.example/",
    MAPS_S3_ACCESS_KEY_ID: "id",
    MAPS_S3_SECRET_ACCESS_KEY: "secret",
    MAPS_S3_ADDRESSING: "virtual",
  });
  assertEquals(maps.mapsS3, {
    endpoint: "https://storage.example",
    bucket: "maps",
    region: "us-east-1",
    accessKeyId: "id",
    secretAccessKey: "secret",
    addressing: "virtual",
  });
  const error = assertThrows(
    () => parseConfig({ APP_ENV: "local", S3_ENDPOINT: "https://x.test" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["S3_ACCESS_KEY_ID"]);
});

Deno.test("the app-bundles bucket and the live-update key are optional", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).bundles, undefined);
  const config = parseConfig({
    APP_ENV: "local",
    BUNDLES_S3_ENDPOINT: "https://bucket.test/",
    BUNDLES_S3_ACCESS_KEY_ID: "id",
    BUNDLES_S3_SECRET_ACCESS_KEY: "secret",
    LIVE_UPDATE_PUBLIC_KEY:
      "-----BEGIN PUBLIC KEY-----\\nabc\\n-----END PUBLIC KEY-----",
  });
  assertEquals(config.bundles, {
    s3: {
      endpoint: "https://bucket.test",
      bucket: "app-bundles",
      region: "us-east-1",
      addressing: "path",
      accessKeyId: "id",
      secretAccessKey: "secret",
    },
    publicKey: "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----",
  });
  const partial = assertThrows(
    () =>
      parseConfig({ APP_ENV: "local", BUNDLES_S3_ENDPOINT: "https://x.test" }),
    ConfigError,
  );
  assertEquals(partial.issues.map((i) => i.variable), [
    "BUNDLES_S3_ACCESS_KEY_ID",
  ]);
  const keyOnly = assertThrows(
    () => parseConfig({ APP_ENV: "local", LIVE_UPDATE_PUBLIC_KEY: "pem" }),
    ConfigError,
  );
  assertEquals(keyOnly.issues.map((i) => i.variable), [
    "LIVE_UPDATE_PUBLIC_KEY",
  ]);
});

const apnsEnv = {
  APNS_KEY: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----",
  APNS_KEY_ID: "KEY1",
  APNS_TEAM_ID: "TEAM1",
};
const fcmEnv = {
  FCM_SERVICE_ACCOUNT: JSON.stringify({
    project_id: "jetlag",
    client_email: "svc@jetlag.example",
    private_key: "pem",
  }),
};
const vapidEnv = {
  VAPID_PUBLIC_KEY: "pub",
  VAPID_PRIVATE_KEY: "priv",
  VAPID_SUBJECT: "mailto:ops@jetlag.example",
};

Deno.test("push credentials are read as secrets in groups", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).push, {});
  const config = parseConfig({
    APP_ENV: "local",
    ...apnsEnv,
    ...fcmEnv,
    ...vapidEnv,
  });
  assertEquals(config.push.apns, {
    keyPem: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
    keyId: "KEY1",
    teamId: "TEAM1",
  });
  assertEquals(config.push.fcm, {
    projectId: "jetlag",
    clientEmail: "svc@jetlag.example",
    privateKeyPem: "pem",
  });
  assertEquals(config.push.vapid?.subject, "mailto:ops@jetlag.example");
});

Deno.test("the Apple sign-in key is read as a group", () => {
  const env = {
    APP_ENV: "local",
    APPLE_TEAM_ID: "TEAM1",
    APPLE_KEY_ID: "KEY1",
    APPLE_PRIVATE_KEY:
      "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----",
  };
  assertEquals(parseConfig(env).identity.appleSignIn, {
    teamId: "TEAM1",
    keyId: "KEY1",
    privateKey: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
  });
  assertEquals(
    parseConfig({ APP_ENV: "local" }).identity.appleSignIn,
    undefined,
  );
  const error = assertThrows(
    () => parseConfig({ APP_ENV: "local", APPLE_TEAM_ID: "TEAM1" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["APPLE_KEY_ID"]);
});

Deno.test("a partly set credential group is refused", () => {
  const error = assertThrows(
    () => parseConfig({ APP_ENV: "local", APNS_KEY: "pem" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), ["APNS_KEY_ID"]);
  assertThrows(
    () => parseConfig({ APP_ENV: "local", FCM_SERVICE_ACCOUNT: "{not json" }),
    ConfigError,
  );
  assertThrows(
    () =>
      parseConfig({
        APP_ENV: "local",
        ...vapidEnv,
        VAPID_SUBJECT: "ops@jetlag.example",
      }),
    ConfigError,
  );
});

Deno.test("credentials never appear in a config error", () => {
  const error = assertThrows(
    () =>
      parseConfig({
        APP_ENV: "local",
        FCM_SERVICE_ACCOUNT: '{"private_key":"TOPSECRET"',
      }),
    ConfigError,
  );
  assertEquals(error.message.includes("TOPSECRET"), false);
});

Deno.test("client ids are read per provider and platform", () => {
  const config = parseConfig({
    APP_ENV: "local",
    APPLE_CLIENT_IDS_IOS: "dev.example.app",
    APPLE_CLIENT_IDS_WEB: "dev.example.web, dev.example.web2",
    GOOGLE_CLIENT_IDS_ANDROID: "123.apps.googleusercontent.com",
  });
  assertEquals(config.identity.apple, {
    web: ["dev.example.web", "dev.example.web2"],
    ios: ["dev.example.app"],
    android: [],
  });
  assertEquals(config.identity.google.android, [
    "123.apps.googleusercontent.com",
  ]);
  assertEquals(config.identity.google.ios, []);
  assertEquals(config.identity.devIssuerUrl, "http://localhost:8444");
});

const KEY_A = "dGVzdC1wZXBwZXItb25lLXRlc3QtcGVwcGVyLW9uZS0wMDAwMDA";
const KEY_B = "dGVzdC1wZXBwZXItdHdvLXRlc3QtcGVwcGVyLXR3by0wMDAwMDA";

Deno.test("unlock peppers: local and test get the dev key, production none", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).unlock?.current, "dev");
  assertEquals(parseConfig({ APP_ENV: "test" }).unlock?.current, "dev");
  // Production never falls back. The unlock routes stay off instead.
  assertEquals(parseConfig(productionEnv).unlock, undefined);
});

Deno.test("unlock peppers: kid:key pairs and a current kid", () => {
  const config = parseConfig({
    ...productionEnv,
    UNLOCK_PEPPERS: `2026a:${KEY_A},2026b:${KEY_B}`,
    UNLOCK_PEPPER_CURRENT: "2026b",
  });
  assertEquals(config.unlock, {
    keys: { "2026a": KEY_A, "2026b": KEY_B },
    current: "2026b",
  });
});

Deno.test("unlock peppers: refuses bad lists without repeating the key", () => {
  const bad = [
    { UNLOCK_PEPPERS: `k1:${KEY_A}` },
    { UNLOCK_PEPPERS: `k1:${KEY_A}`, UNLOCK_PEPPER_CURRENT: "k2" },
    { UNLOCK_PEPPERS: "k1:short", UNLOCK_PEPPER_CURRENT: "k1" },
    { UNLOCK_PEPPERS: KEY_A, UNLOCK_PEPPER_CURRENT: "k1" },
    {
      UNLOCK_PEPPERS: `k1:${KEY_A},k1:${KEY_B}`,
      UNLOCK_PEPPER_CURRENT: "k1",
    },
  ];
  for (const env of bad) {
    const error = assertThrows(
      () => parseConfig({ ...productionEnv, ...env }),
      ConfigError,
    );
    assertEquals(error.issues[0]?.variable, "UNLOCK_PEPPERS");
    assertEquals(error.message.includes(KEY_A), false);
  }
});

Deno.test("MAIL=postmark reads the token, stream and sender", () => {
  const config = parseConfig(productionEnv);
  assertEquals(config.postmark, {
    serverToken: "00000000-0000-4000-8000-000000000000",
    messageStream: "outbound",
    from: "JetLag <noreply@mail.jetlag.example>",
  });
  assertEquals(
    parseConfig({ ...productionEnv, POSTMARK_MESSAGE_STREAM: "jetlag-auth" })
      .postmark?.messageStream,
    "jetlag-auth",
  );
});

Deno.test("MAIL=postmark refuses to start without token or sender", () => {
  for (const appEnv of ["staging", "production"]) {
    const { POSTMARK_SERVER_TOKEN: _t, MAIL_FROM: _f, ...rest } = productionEnv;
    const error = assertThrows(
      () => parseConfig({ ...rest, APP_ENV: appEnv }),
      ConfigError,
    );
    assertEquals(error.issues.map((i) => i.variable), [
      "POSTMARK_SERVER_TOKEN",
      "MAIL_FROM",
    ]);
  }
});

Deno.test("MAIL=postmark checks the sender and the stream", () => {
  for (const from of ["a@b.c, d@e.f", "Evil\r\nBcc: x@y.z <a@b.c>", "nope"]) {
    const error = assertThrows(
      () => parseConfig({ ...productionEnv, MAIL_FROM: from }),
      ConfigError,
    );
    assertEquals(error.issues.map((i) => i.variable), ["MAIL_FROM"]);
  }
  assertEquals(
    parseConfig({ ...productionEnv, MAIL_FROM: "noreply@jetlag.example" })
      .postmark?.from,
    "noreply@jetlag.example",
  );
  const error = assertThrows(
    () => parseConfig({ ...productionEnv, POSTMARK_MESSAGE_STREAM: "a b" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable), [
    "POSTMARK_MESSAGE_STREAM",
  ]);
});
