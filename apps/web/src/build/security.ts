// The security headers both Websites send (05 §13 "Web app hardening"), and the
// checks that no policy or page lets an inline script run. The web app and the
// apex site share this file.

import type { Directives } from "./csp.ts";

/** Keywords that a CSP source list writes in single quotes. */
const KEYWORDS = new Set([
  "self",
  "none",
  "unsafe-inline",
  "unsafe-eval",
  "unsafe-hashes",
  "strict-dynamic",
  "wasm-unsafe-eval",
]);

/** `Directives` as a policy string, quoting keywords like SvelteKit does. */
export function serializePolicy(directives: Directives): string {
  return Object.entries(directives)
    .map(([name, sources]) =>
      [name, ...sources.map((s) => KEYWORDS.has(s) ? `'${s}'` : s)].join(" ")
    )
    .join("; ");
}

/** 2 years, every subdomain, and eligible for the browsers' preload list. */
export const HSTS = "max-age=63072000; includeSubDomains; preload";

/** The headers every response carries, whatever the policy and permissions. */
export function securityHeaders(
  policy: string,
  permissions: string,
): [string, string][] {
  return [
    ["Content-Security-Policy", policy],
    ["Strict-Transport-Security", HSTS],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["Permissions-Policy", permissions],
    ["X-Content-Type-Options", "nosniff"],
  ];
}

/** Lays out one `_headers` rule. */
export function headerRule(
  pattern: string,
  headers: readonly (readonly [string, string])[],
): string {
  return [pattern, ...headers.map(([name, value]) => `  ${name}: ${value}`), ""]
    .join("\n");
}

const SCRIPT_DIRECTIVES = ["script-src", "script-src-elem", "script-src-attr"];

/**
 * Sources of a policy that allow inline script, `eval`, or a script from
 * anywhere. Empty for a policy that runs our own files only. A missing
 * directive falls back like the browser does: `script-src-elem` and
 * `script-src-attr` to `script-src`, and that to `default-src`.
 */
export function scriptAllowances(policy: string): string[] {
  const directives = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === undefined || name === "") continue;
    // The first of a repeated directive counts.
    if (!directives.has(name.toLowerCase())) {
      directives.set(name.toLowerCase(), sources);
    }
  }
  const base = directives.get("script-src") ?? directives.get("default-src") ??
    [];
  const found: string[] = [];
  for (const name of SCRIPT_DIRECTIVES) {
    for (const source of directives.get(name) ?? base) {
      const s = source.toLowerCase();
      if (
        s === "'unsafe-inline'" || s === "'unsafe-eval'" ||
        s === "'unsafe-hashes'" || s === "'strict-dynamic'" ||
        s.startsWith("'nonce-") || /^'sha(256|384|512)-/.test(s) ||
        s === "*" || s === "data:" || s === "blob:" || s === "https:" ||
        s === "http:" || s === "filesystem:"
      ) {
        found.push(`${name} ${source}`);
      }
    }
  }
  return found;
}

/** The policy in a page's `<meta http-equiv="content-security-policy">`. */
export function metaPolicy(html: string): string | undefined {
  const tag = html.match(
    /<meta[^>]+http-equiv="content-security-policy"[^>]*>/i,
  );
  return tag?.[0].match(/content="([^"]*)"/i)?.[1];
}

/**
 * Inline script in a page: a `<script>` without `src`, an `on…=` event handler
 * attribute or a `javascript:` URL. Data blocks (`type="application/json"`) do
 * not run and are fine.
 */
export function inlineScripts(html: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1];
    if (
      type !== undefined &&
      !/^(module|text\/javascript|application\/javascript)$/i.test(type)
    ) continue;
    found.push(m[0]);
  }
  for (const m of html.matchAll(/<[a-z][^>]*\s(on[a-z]+)\s*=/gi)) {
    found.push(`${m[1]}= attribute`);
  }
  for (
    const _ of html.matchAll(
      /\b(?:href|src|action)\s*=\s*["']?\s*javascript:/gi,
    )
  ) {
    found.push("javascript: URL");
  }
  return found;
}
