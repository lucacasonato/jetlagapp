import { expect, test } from "vitest";
import { dropScriptHashes, externalizeBootstrap } from "./bootstrap.ts";
import { contentSecurityPolicy } from "./csp.ts";
import { headersFile } from "./deploy.ts";
import { headersFor, parseHeaders } from "./headers.ts";
import {
  inlineScripts,
  metaPolicy,
  scriptAllowances,
  serializePolicy,
} from "./security.ts";

// A sample of what SvelteKit writes into the fallback page.
const FALLBACK = `<!doctype html>
<html><head>
<meta http-equiv="content-security-policy" content="default-src 'self'; script-src 'self' 'sha256-abc123='; style-src 'self'">
</head><body><div id="app">
			<script>
				{
					__sveltekit_1swl8fm = {
						base: "",
						version: "1"
					};

					const element = document.currentScript.parentElement;

					import("/_app/immutable/entry/start.js").then(async (kit) => {
						kit.init(__sveltekit_1swl8fm);
						kit.start(await import("/_app/immutable/entry/app.js"), element);
					});
				}
			</script>
		</div></body></html>`;

test("the web headers carry the 05 §13 set and no script allowance", () => {
  const env = {
    JETLAG_PUBLIC_API_URL: "https://api.example.com",
    JETLAG_BUCKET_ORIGINS: "https://media.example.com",
  };
  const headers = headersFor(parseHeaders(headersFile(env)), "/rooms/abc");
  const policy = headers.get("Content-Security-Policy") ?? "";
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("connect-src 'self' https://api.example.com");
  expect(policy).toContain("wss://api.example.com");
  expect(policy).toContain("https://media.example.com");
  expect(policy).toContain("worker-src 'self' blob:");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(scriptAllowances(policy)).toEqual([]);
  expect(headers.get("Strict-Transport-Security")).toMatch(
    /max-age=\d{8,}; includeSubDomains; preload/,
  );
  expect(headers.get("Referrer-Policy")).toBe(
    "strict-origin-when-cross-origin",
  );
  expect(headers.get("Permissions-Policy")).toBe(
    "camera=(self), geolocation=(self), microphone=(self)",
  );
  expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
});

test("the header policy and the page policy say the same", () => {
  const header = headersFor(parseHeaders(headersFile()), "/")
    .get("Content-Security-Policy");
  expect(header).toBe(
    `${serializePolicy(contentSecurityPolicy({}))}; frame-ancestors 'none'`,
  );
});

test("scriptAllowances finds every way to run an inline script", () => {
  const bad = (policy: string) => scriptAllowances(policy).length > 0;
  expect(bad("default-src 'self'; script-src 'self'")).toBe(false);
  expect(bad("default-src 'self'")).toBe(false);
  expect(bad("default-src 'none'; style-src 'self'")).toBe(false);
  expect(bad("script-src 'self' 'unsafe-inline'")).toBe(true);
  expect(bad("script-src 'self' 'unsafe-eval'")).toBe(true);
  expect(bad("script-src 'self' 'nonce-abc'")).toBe(true);
  expect(bad("script-src 'self' 'sha256-abc='")).toBe(true);
  expect(bad("script-src 'self' 'strict-dynamic'")).toBe(true);
  expect(bad("script-src 'self' data:")).toBe(true);
  expect(bad("script-src 'self' https:")).toBe(true);
  expect(bad("script-src *")).toBe(true);
  // Falls back to default-src.
  expect(bad("default-src 'self' 'unsafe-inline'")).toBe(true);
  // A narrower directive can open what script-src closes.
  expect(bad("script-src 'self'; script-src-elem 'self' 'unsafe-inline'"))
    .toBe(true);
  expect(bad("script-src 'self'; script-src-attr 'unsafe-inline'")).toBe(true);
  // style-src-attr is about styles, not scripts.
  expect(bad("script-src 'self'; style-src-attr 'unsafe-inline'")).toBe(false);
});

test("inlineScripts finds inline code and ignores external and data scripts", () => {
  expect(inlineScripts('<script src="/a.js"></script>')).toEqual([]);
  expect(inlineScripts('<script type="module" src="/a.js"></script>'))
    .toEqual([]);
  expect(inlineScripts('<script type="application/json">{}</script>'))
    .toEqual([]);
  expect(inlineScripts("<script>alert(1)</script>")).toHaveLength(1);
  expect(inlineScripts('<script type="module">alert(1)</script>'))
    .toHaveLength(1);
  expect(inlineScripts('<a href="x" onclick="alert(1)">x</a>')).toHaveLength(
    1,
  );
  expect(inlineScripts('<a href="javascript:alert(1)">x</a>')).toHaveLength(1);
  expect(inlineScripts("<p>onclick = nothing</p>")).toEqual([]);
});

test("the bootstrap becomes a module file and loses its hash", () => {
  expect(inlineScripts(FALLBACK)).toHaveLength(1);
  const boot = externalizeBootstrap(FALLBACK);
  expect(inlineScripts(boot.html)).toEqual([]);
  expect(boot.html).toContain(`<script type="module" src="/${boot.path}">`);
  expect(boot.path).toMatch(/^_app\/immutable\/boot\.[\w-]{8}\.js$/);
  expect(boot.source).toContain("globalThis.__sveltekit_1swl8fm = {");
  expect(boot.source).toContain('document.getElementById("app")');
  expect(boot.source).not.toContain("currentScript");

  const page = dropScriptHashes(boot.html);
  const policy = metaPolicy(page) ?? "";
  expect(policy).toContain("script-src 'self';");
  expect(scriptAllowances(policy)).toEqual([]);
  expect(scriptAllowances(metaPolicy(boot.html) ?? "")).not.toEqual([]);
  // A page policy without hashes has nothing to drop.
  expect(dropScriptHashes(page)).toBe(page);
});

test("a second inline script or an unknown bootstrap fails the build", () => {
  expect(() => externalizeBootstrap(`${FALLBACK}<script>evil()</script>`))
    .toThrow(/found 2/);
  expect(() => externalizeBootstrap("<script>start()</script>")).toThrow(
    /shape/,
  );
  expect(() => externalizeBootstrap("<p>no script</p>")).toThrow(/found 0/);
});
