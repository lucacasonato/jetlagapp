import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { headersFor, parseHeaders } from "../../web/src/build/headers.ts";
import {
  inlineScripts,
  scriptAllowances,
} from "../../web/src/build/security.ts";
import {
  androidPasskeyOrigins,
  apkKeyHash,
  appleAppSiteAssociation,
  assetLinks,
  parseAssociation,
  placeholders,
} from "./association.ts";
import { headersFile, WELL_KNOWN } from "./headers.ts";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const real = parseAssociation({
  appleTeamId: "AB12CD34EF",
  iosBundleId: "dev.lcas.jetlagapp",
  androidPackage: "dev.lcas.jetlagapp",
  androidCertSha256: {
    release: Array.from(
      { length: 32 },
      (_, i) => (i * 7 % 256).toString(16).padStart(2, "0").toUpperCase(),
    ).join(":"),
    upload: Array.from({ length: 32 }, () => "FF").join(":"),
  },
});

test("the apex headers carry the 05 §13 set and run no script", () => {
  const rules = parseHeaders(headersFile());
  for (const path of ["/", "/join/abc", "/.well-known/assetlinks.json"]) {
    const headers = headersFor(rules, path);
    const policy = headers.get("Content-Security-Policy") ?? "";
    expect(scriptAllowances(policy)).toEqual([]);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(headers.get("Strict-Transport-Security")).toMatch(
      /max-age=\d{8,}; includeSubDomains; preload/,
    );
    expect(headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headers.get("Permissions-Policy")).toBe(
      "camera=(), geolocation=(), microphone=()",
    );
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  }
});

test("the association files are served as JSON", () => {
  const rules = parseHeaders(headersFile());
  for (const path of WELL_KNOWN) {
    expect(headersFor(rules, path).get("Content-Type")).toBe(
      "application/json",
    );
  }
  expect(headersFor(rules, "/").get("Content-Type")).toBeUndefined();
});

test("the apex page has no inline script", () => {
  expect(inlineScripts(read("../public/index.html"))).toEqual([]);
});

test("apple-app-site-association has webcredentials and applinks", () => {
  const file = appleAppSiteAssociation(real);
  expect(file).toEqual({
    applinks: {
      details: [
        {
          appIDs: ["AB12CD34EF.dev.lcas.jetlagapp"],
          components: [{ "/": "/join/*" }, { "/": "/l/*" }],
        },
      ],
    },
    webcredentials: { apps: ["AB12CD34EF.dev.lcas.jetlagapp"] },
  });
});

test("assetlinks.json lists the release and the upload certificate", () => {
  const [entry] = assetLinks(real) as {
    relation: string[];
    target: { package_name: string; sha256_cert_fingerprints: string[] };
  }[];
  expect(entry?.relation).toEqual([
    "delegate_permission/common.handle_all_urls",
    "delegate_permission/common.get_login_creds",
  ]);
  expect(entry?.target.package_name).toBe("dev.lcas.jetlagapp");
  expect(entry?.target.sha256_cert_fingerprints).toEqual([
    real.androidCertSha256.release,
    real.androidCertSha256.upload,
  ]);
});

test("apk-key-hash is the base64url of the certificate digest", () => {
  const all = Array.from({ length: 32 }, () => "FF").join(":");
  expect(apkKeyHash(all)).toBe(
    `android:apk-key-hash:${"_".repeat(42)}8`,
  );
  const zero = Array.from({ length: 32 }, () => "00").join(":");
  expect(apkKeyHash(zero)).toBe(`android:apk-key-hash:${"A".repeat(43)}`);
  expect(androidPasskeyOrigins(real)).toHaveLength(2);
  expect(() => apkKeyHash("ff:ff")).toThrow();
});

test("the committed file is valid and still has placeholders to fill", () => {
  const committed = parseAssociation(
    JSON.parse(read("../app-association.json")),
  );
  expect(committed.iosBundleId).toBe("dev.lcas.jetlagapp");
  expect(placeholders(committed)).toEqual([
    "appleTeamId",
    "androidCertSha256.release",
    "androidCertSha256.upload",
  ]);
  expect(placeholders(real)).toEqual([]);
});

test("a malformed association file is refused", () => {
  const base = JSON.parse(read("../app-association.json"));
  expect(() => parseAssociation({ ...base, appleTeamId: "short" })).toThrow();
  expect(() => parseAssociation({ ...base, iosBundleId: "nope" })).toThrow();
  expect(() =>
    parseAssociation({
      ...base,
      androidCertSha256: { ...base.androidCertSha256, upload: "ab:cd" },
    })
  ).toThrow();
  expect(() => parseAssociation(null)).toThrow();
});
