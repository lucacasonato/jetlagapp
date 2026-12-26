import { expect, test } from "vitest";
import { bucketOrigins, contentSecurityPolicy, parseOrigin } from "./csp.ts";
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
    "jetlag-pack:",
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
  expect(() => parseOrigin("http://api.example.com", "x")).toThrow();
  expect(() => parseOrigin("https://api.example.com/v1", "x")).toThrow();
  expect(() => parseOrigin("nope", "x")).toThrow();
  expect(bucketOrigins({ JETLAG_BUCKET_ORIGINS: "" })).toEqual([]);
});

test("config.json carries the api and the bundle", () => {
  expect(runtimeConfig({})).toEqual({ apiUrl: "", bundleId: "dev" });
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
  });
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
