// The small pieces under email and passkey sign-in.
import { assertEquals, assertThrows } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { ConfigError, DEV_AUTH, parseConfig } from "../config.ts";
import { DEFAULT_SEND_GUARD } from "./send-guard.ts";
import { openStorage } from "../db/open.ts";
import { deviceOf, parseClientHeader } from "./client.ts";
import {
  clearedRefreshCookie,
  passesCsrfCheck,
  readCookie,
  refreshCookie,
} from "./cookie.ts";
import { clientKeyOf } from "../api/handler.ts";
import { ipPrefix } from "./ip.ts";
import { KeyedHasher } from "./keyed.ts";
import { RateWindows } from "./rate.ts";
import { START } from "./testing.ts";

Deno.test("ipPrefix keeps the network and drops the host", () => {
  assertEquals(ipPrefix("192.0.2.77"), "192.0.2.0/24");
  assertEquals(ipPrefix("::ffff:192.0.2.77"), "192.0.2.0/24");
  assertEquals(ipPrefix("2001:db8:1:2:3:4:5:6"), "2001:db8:1::/48");
  assertEquals(ipPrefix("2001:db8::1"), "2001:db8:0::/48");
  assertEquals(ipPrefix("::1"), "0:0:0::/48");
  for (const bad of ["unknown", "", "999.1.1.1", "1.2.3", "2001:::1", "x:y"]) {
    assertEquals(ipPrefix(bad), null, bad);
  }
});

Deno.test("X-Client names the platform and the device details", () => {
  const parse = (value: string | null) =>
    parseClientHeader(
      new Headers(value === null ? {} : { "x-client": value }),
    );
  const ios = parse(
    "ios/2026.12.3 (bundle 2026.12.20-3; bridge 3.2; os 27.3; locale de-CH)",
  )!;
  assertEquals(ios, {
    platform: "ios",
    version: "2026.12.3",
    bridgeVersion: "3.2",
    locale: "de-CH",
  });
  assertEquals(deviceOf(ios, "dev_AAAAAAAAAAAAAAAAAAAAAA"), {
    platform: "ios",
    deviceId: "dev_AAAAAAAAAAAAAAAAAAAAAA",
    nativeBuild: "2026.12.3",
    bridgeVersion: "3.2",
    locale: "de-CH",
  });
  assertEquals(deviceOf(parse("web/2026.12.3")!, undefined), {
    platform: "web",
  });
  for (const bad of [null, "", "curl/8", "ios", "ios/", "tv/1.0"]) {
    assertEquals(parse(bad), null, String(bad));
  }
});

Deno.test("the refresh cookie has the attributes from the plan", () => {
  const clock = new FakeClock(START);
  const set = refreshCookie(
    "jlrt.x.y",
    START.add({ hours: 1 }),
    clock,
  );
  assertEquals(
    set,
    "jl_refresh=jlrt.x.y; Path=/v1/auth/refresh; Max-Age=3600; HttpOnly; Secure; SameSite=Strict",
  );
  assertEquals(
    clearedRefreshCookie(),
    "jl_refresh=; Path=/v1/auth/refresh; Max-Age=0; HttpOnly; Secure; SameSite=Strict",
  );
  const headers = new Headers({ cookie: "a=1; jl_refresh=abc; b=2" });
  assertEquals(readCookie(headers, "jl_refresh"), "abc");
  assertEquals(readCookie(headers, "missing"), null);
  assertEquals(
    readCookie(new Headers({ cookie: "jl_refresh=" }), "jl_refresh"),
    null,
  );
});

Deno.test("the CSRF check needs our origin and X-Client", () => {
  const allowed = ["https://app.example"];
  const check = (h: Record<string, string>) =>
    passesCsrfCheck(new Headers(h), allowed);
  assertEquals(
    check({ origin: "https://app.example", "x-client": "web/1" }),
    true,
  );
  assertEquals(check({ origin: "https://app.example" }), false);
  assertEquals(check({ "x-client": "web/1" }), false);
  assertEquals(
    check({ origin: "https://app.example.evil", "x-client": "web/1" }),
    false,
  );
  assertEquals(check({ origin: "null", "x-client": "web/1" }), false);
});

Deno.test("sliding windows count, refuse without counting and recover", () => {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  const windows = new RateWindows(storage.main, clock);
  const limit = { count: 2, window: Temporal.Duration.from({ minutes: 10 }) };
  assertEquals(windows.take([["a", limit]]), { ok: true });
  clock.advance(Temporal.Duration.from({ minutes: 4 }));
  assertEquals(windows.take([["a", limit]]), { ok: true });
  clock.advance(Temporal.Duration.from({ minutes: 1 }));
  const refused = windows.take([["a", limit]]);
  assertEquals(refused.ok, false);
  if (!refused.ok) {
    // The oldest event leaves the window at minute 10.
    assertEquals(refused.retryAfter.total("minutes"), 5);
  }
  // A refused try is not counted, and a full bucket stops the others too.
  assertEquals(windows.take([["b", limit], ["a", limit]]).ok, false);
  assertEquals(windows.take([["b", limit]]), { ok: true });
  clock.advance(Temporal.Duration.from({ minutes: 5 }));
  assertEquals(windows.take([["a", limit]]), { ok: true });
  storage.close();
});

Deno.test("keyed hashes depend on the key and the domain", async () => {
  const a = new KeyedHasher("a".repeat(32));
  const b = new KeyedHasher("b".repeat(32));
  const h = await a.hex("code", "id", "123456");
  assertEquals(h.length, 64);
  assertEquals(h, await a.hex("code", "id", "123456"));
  for (
    const other of [
      await b.hex("code", "id", "123456"),
      await a.hex("link", "id", "123456"),
      await a.hex("code", "id", "123457"),
    ]
  ) {
    assertEquals(other === h, false);
  }
});

Deno.test("config: local gets development sign-in settings", () => {
  const config = parseConfig({ APP_ENV: "local" });
  assertEquals(config.auth, DEV_AUTH);
  assertEquals(config.auth!.rpId, "localhost");
});

Deno.test("config: staging and production need all sign-in settings or none", () => {
  const deployed = {
    APP_ENV: "staging",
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
  assertEquals(parseConfig(deployed).auth, undefined);

  const error = assertThrows(
    () => parseConfig({ ...deployed, RP_ID: "jetlag.example" }),
    ConfigError,
  );
  assertEquals(error.issues.map((i) => i.variable).sort(), [
    "AUTH_SECRET",
    "WEB_ORIGINS",
  ]);

  const config = parseConfig({
    ...deployed,
    RP_ID: "jetlag.example",
    AUTH_SECRET: "s".repeat(32),
    WEB_ORIGINS: "https://app.jetlag.example, https://staging.jetlag.example",
    PASSKEY_ORIGINS: "android:apk-key-hash:abc",
  });
  assertEquals(config.auth, {
    secret: "s".repeat(32),
    rpId: "jetlag.example",
    rpName: "Jet Lag",
    webOrigins: [
      "https://app.jetlag.example",
      "https://staging.jetlag.example",
    ],
    passkeyOrigins: ["android:apk-key-hash:abc"],
    sendGuard: DEFAULT_SEND_GUARD,
  });

  for (
    const bad of [
      { AUTH_SECRET: "short" },
      { WEB_ORIGINS: "https://app.jetlag.example/path" },
    ]
  ) {
    assertThrows(
      () =>
        parseConfig({
          ...deployed,
          RP_ID: "jetlag.example",
          AUTH_SECRET: "s".repeat(32),
          WEB_ORIGINS: "https://app.jetlag.example",
          ...bad,
        }),
      ConfigError,
    );
  }
});

Deno.test("the client key is the entry the trusted proxy appended, else the peer", () => {
  const xff = (value: string) => new Headers({ "x-forwarded-for": value });
  assertEquals(
    clientKeyOf(xff("1.1.1.1, 203.0.113.9"), 1, "10.0.0.1"),
    "203.0.113.9",
  );
  assertEquals(
    clientKeyOf(xff("1.1.1.1, 203.0.113.9"), 0, "10.0.0.1"),
    "10.0.0.1",
  );
  assertEquals(clientKeyOf(xff("203.0.113.9"), 2, "10.0.0.1"), "10.0.0.1");
  assertEquals(clientKeyOf(new Headers(), 1, "10.0.0.1"), "10.0.0.1");
  assertEquals(clientKeyOf(new Headers(), 0, undefined), "unknown");
});

Deno.test("config: trusted proxy hops default to 1 when deployed and 0 locally", () => {
  assertEquals(parseConfig({ APP_ENV: "local" }).trustedProxyHops, 0);
  assertEquals(
    parseConfig({ APP_ENV: "test", TRUSTED_PROXY_HOPS: "2" }).trustedProxyHops,
    2,
  );
  const deployed = {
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
  assertEquals(parseConfig(deployed).trustedProxyHops, 1);
  assertThrows(
    () => parseConfig({ ...deployed, TRUSTED_PROXY_HOPS: "-1" }),
    ConfigError,
  );
});
