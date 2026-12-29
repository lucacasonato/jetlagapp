import { expect, test } from "vitest";
import {
  allowsTestTools,
  appEnvOf,
  SIMULATED_LOCATION_MARK,
  testToolMarksIn,
} from "./app-env.ts";
import {
  basemapFallbackUrl,
  bucketOrigins,
  contentSecurityPolicy,
  DEFAULT_BASEMAP_FALLBACK_URL,
  parseOrigin,
} from "./csp.ts";
import { headersFile, runtimeConfig } from "./deploy.ts";
import { headersFor, parseHeaders } from "./headers.ts";

test("the policy lets the shells serve packs and nothing else broader", () => {
  const policy = contentSecurityPolicy({});
  expect(policy["connect-src"]).toContain("jetlag-pack:");
  expect(policy["worker-src"]).toContain("jetlag-pack:");
  expect(policy["img-src"]).not.toContain("jetlag-pack:");
  expect(policy["script-src"]).toEqual(["self"]);
  expect(policy["style-src"]).toEqual(["self"]);
  expect(policy["default-src"]).toEqual(["self"]);
  expect(policy["object-src"]).toEqual(["none"]);
  // Scripts and stylesheets are ours only. Inline style attributes are the one
  // exception, because the components use them for custom properties.
  expect(policy["style-src-attr"]).toEqual(["unsafe-inline"]);
  const { "style-src-attr": _attr, ...rest } = policy;
  const everything = JSON.stringify(rest);
  expect(everything).not.toContain("unsafe");
  expect(everything).not.toContain("*");
});

test("the api, its socket and the buckets go into connect-src", () => {
  const policy = contentSecurityPolicy({
    JETLAG_PUBLIC_API_URL: "https://api.example.com",
    JETLAG_BUCKET_ORIGINS:
      "https://media.example.com, https://maps.example.com",
  });
  expect(policy["connect-src"]).toEqual([
    "self",
    "https://api.example.com",
    "wss://api.example.com",
    "https://media.example.com",
    "https://maps.example.com",
    "https://tiles.openfreemap.org",
    "jetlag-pack:",
    "blob:",
  ]);
  expect(policy["img-src"]).toContain("https://media.example.com");
});

test("origins must be https origins without a path", () => {
  expect(parseOrigin("https://api.example.com/", "x")).toBe(
    "https://api.example.com",
  );
  expect(parseOrigin("http://localhost:8443", "x")).toBe(
    "http://localhost:8443",
  );
  expect(parseOrigin("http://127.0.0.1:8444", "x")).toBe(
    "http://127.0.0.1:8444",
  );
  expect(() => parseOrigin("http://api.example.com", "x")).toThrow();
  expect(() => parseOrigin("https://api.example.com/v1", "x")).toThrow();
  expect(() => parseOrigin("nope", "x")).toThrow();
  expect(bucketOrigins({ JETLAG_BUCKET_ORIGINS: "" })).toEqual([]);
});

test("config.json carries the api and the bundle", () => {
  expect(runtimeConfig({})).toEqual({
    apiUrl: "",
    bundleId: "dev",
    basemapFallbackUrl: DEFAULT_BASEMAP_FALLBACK_URL,
  });
  expect(
    runtimeConfig(
      {
        JETLAG_PUBLIC_API_URL: "https://api.example.com",
        JETLAG_BUNDLE_ID: "2026.12.25-1",
        // The update channel comes from the shell, not from the build.
        JETLAG_CHANNEL: "beta",
      } as Parameters<typeof runtimeConfig>[0],
    ),
  ).toEqual({
    apiUrl: "https://api.example.com",
    bundleId: "2026.12.25-1",
    basemapFallbackUrl: DEFAULT_BASEMAP_FALLBACK_URL,
  });
});

test("the editor's fallback basemap is a config value, and its origin is allowed", () => {
  // OpenFreeMap unless the build names another (a self-hosted planet).
  expect(basemapFallbackUrl({})).toBe("https://tiles.openfreemap.org/planet");
  const own = {
    JETLAG_BASEMAP_FALLBACK_URL: "https://maps.example.com/planet.pmtiles",
  };
  expect(runtimeConfig(own).basemapFallbackUrl).toBe(
    "https://maps.example.com/planet.pmtiles",
  );
  expect(contentSecurityPolicy(own)["connect-src"]).toContain(
    "https://maps.example.com",
  );
  expect(contentSecurityPolicy(own)["connect-src"]).not.toContain(
    "https://tiles.openfreemap.org",
  );
  // Vector tiles are fetched, never loaded as images.
  expect(contentSecurityPolicy({})["img-src"]).not.toContain(
    "https://tiles.openfreemap.org",
  );
  expect(() => basemapFallbackUrl({ JETLAG_BASEMAP_FALLBACK_URL: "nope" }))
    .toThrow();
  expect(() =>
    basemapFallbackUrl({
      JETLAG_BASEMAP_FALLBACK_URL: "http://tiles.example.com/planet",
    })
  ).toThrow();
});

test("config.json names the sign-in providers a build has", () => {
  expect(
    runtimeConfig({
      JETLAG_DEV_IDP_URL: "http://localhost:18444",
      JETLAG_GOOGLE_CLIENT_ID: "id.apps.example",
    }).social,
  ).toEqual({
    devIssuerUrl: "http://localhost:18444",
    googleClientId: "id.apps.example",
  });
  expect(runtimeConfig({}).social).toBeUndefined();
  // The dev issuer is a local address, never a plain http host elsewhere.
  expect(() => runtimeConfig({ JETLAG_DEV_IDP_URL: "http://idp.example.com" }))
    .toThrow();
});

test("test tools are built into local and staging and never into production", () => {
  // Nothing said is production: a build that forgot is the safe one.
  expect(appEnvOf(undefined)).toBe("production");
  expect(appEnvOf("")).toBe("production");
  expect(allowsTestTools(appEnvOf(undefined))).toBe(false);
  expect(allowsTestTools(appEnvOf("production"))).toBe(false);
  expect(allowsTestTools(appEnvOf("local"))).toBe(true);
  expect(allowsTestTools(appEnvOf("staging"))).toBe(true);
  // A typo does not slip through as one or the other.
  expect(() => appEnvOf("prod")).toThrow(/JETLAG_APP_ENV/);
  // An old `config.json` has no environment.
  expect(allowsTestTools(undefined)).toBe(false);
});

test("config.json names its environment, and production names none", () => {
  expect(runtimeConfig({ JETLAG_APP_ENV: "staging" }).appEnv).toBe("staging");
  expect(runtimeConfig({ JETLAG_APP_ENV: "local" }).appEnv).toBe("local");
  // The same file a production build has always written.
  expect(runtimeConfig({ JETLAG_APP_ENV: "production" })).toEqual({
    apiUrl: "",
    bundleId: "dev",
    basemapFallbackUrl: DEFAULT_BASEMAP_FALLBACK_URL,
  });
  expect("appEnv" in runtimeConfig({})).toBe(false);
});

test("a production bundle with the simulator in it is found", () => {
  expect(testToolMarksIn("const a = 1;")).toEqual([]);
  expect(
    testToolMarksIn(`sessionStorage.getItem("${SIMULATED_LOCATION_MARK}")`),
  )
    .toEqual([SIMULATED_LOCATION_MARK]);
  expect(testToolMarksIn("<div data-location-simulator></div>")).toEqual([
    "data-location-simulator",
  ]);
});

test("Apple's script is allowed only in a build that has an Apple client id", () => {
  const without = contentSecurityPolicy({});
  expect(without["script-src"]).toEqual(["self"]);
  const apple = contentSecurityPolicy({
    JETLAG_APPLE_CLIENT_ID: "com.example",
  });
  expect(apple["script-src"]).toEqual([
    "self",
    "https://appleid.cdn-apple.com",
  ]);
  expect(apple["connect-src"]).toContain("https://appleid.apple.com");
  expect(JSON.stringify(apple)).not.toContain("unsafe-eval");
});

test("the headers file sets the framing, transport and cache rules", () => {
  const rules = parseHeaders(headersFile());
  const page = headersFor(rules, "/rooms/abc");
  expect(page.get("Content-Security-Policy")).toContain(
    "frame-ancestors 'none'",
  );
  expect(page.get("Strict-Transport-Security")).toContain("preload");
  expect(page.get("Cache-Control")).toBe("no-cache");
  expect(page.get("Permissions-Policy")).toContain("geolocation=(self)");
  // Hashed assets are immutable, the page is revalidated.
  expect(
    headersFor(rules, "/_app/immutable/entry/start.abc.js").get(
      "Cache-Control",
    ),
  ).toContain("immutable");
});
