// SvelteKit's fallback page starts the app with one inline `<script>` and
// allows it in the policy by hash. 05 §13 wants no inline scripts at all, so
// `finish-build.ts` moves that script into a file under `_app/immutable/` and
// drops the hash from the page policy.
import { createHash } from "node:crypto";

export interface ExternalBootstrap {
  html: string;
  /** Path of the new script, relative to the build output. */
  path: string;
  source: string;
}

const INLINE = /<script>([\s\S]*?)<\/script>/g;

/**
 * Replaces the bootstrap script of a fallback page by `<script type=module
 * src>`. Fails on a page that has another inline script, or a bootstrap whose
 * shape this does not know.
 */
export function externalizeBootstrap(html: string): ExternalBootstrap {
  const scripts = [...html.matchAll(INLINE)];
  const [only] = scripts;
  if (scripts.length !== 1 || only === undefined) {
    throw new Error(
      `expected one inline bootstrap script in the page, found ${scripts.length}`,
    );
  }
  const body = only[1] ?? "";
  const variable = body.match(/^\s*\{\s*(__sveltekit_\w+) = \{/)?.[1];
  if (
    variable === undefined ||
    !body.includes("document.currentScript.parentElement")
  ) {
    throw new Error(
      "the bootstrap script has a shape finish-build.ts does not know",
    );
  }
  // A module has no `currentScript`, and it is strict: the SvelteKit variable
  // is a global that the original assigns without a declaration.
  const source = body
    .replace(`${variable} = {`, `globalThis.${variable} = {`)
    .replace(
      "document.currentScript.parentElement",
      'document.getElementById("app")',
    )
    .replace(/^\s*\n/, "")
    .replace(/\s+$/, "\n");
  const digest = createHash("sha256").update(source).digest("base64url").slice(
    0,
    8,
  );
  const path = `_app/immutable/boot.${digest}.js`;
  const tag = `<script type="module" src="/${path}"></script>`;
  return { html: html.replace(INLINE, tag), path, source };
}

/** Removes the script hashes that SvelteKit put in the page policy. */
export function dropScriptHashes(html: string): string {
  return html.replace(
    /(content="[^"]*?\bscript-src\b)([^";]*)/i,
    (_, head: string, sources: string) =>
      head + sources.replace(/\s+'sha(?:256|384|512)-[^']*'/g, ""),
  );
}
