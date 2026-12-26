// The settings a build carries as data (`config.json`, written by
// `scripts/finish-build.ts`). The same bundle runs on the Website and in the
// shells, so the api address is not compiled in (05 §1.5).
import type { RuntimeConfig, SocialConfig } from "../build/deploy.ts";

export type { RuntimeConfig, SocialConfig };

/** What a page without a `config.json` (`pnpm dev`) uses. */
export const DEV_CONFIG: RuntimeConfig = {
  apiUrl: "",
  bundleId: "dev",
  channel: "internal",
  // The dev issuer of `pnpm dev:stack` (05 §17.4).
  social: { devIssuerUrl: "http://localhost:8444" },
};

/** The api of the local stack, for a shell that has no address of its own. */
export const LOCAL_API = "https://localhost:8443";

function isConfig(value: unknown): value is RuntimeConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v["apiUrl"] === "string" &&
    typeof v["bundleId"] === "string" && typeof v["channel"] === "string";
}

/**
 * Reads `/config.json`. A missing or unreadable file gives the defaults: the
 * dev server has none, and answers the fallback page for it.
 */
export async function loadConfig(
  fetcher: typeof fetch = fetch,
): Promise<RuntimeConfig> {
  try {
    const response = await fetcher("/config.json", { cache: "no-store" });
    if (!response.ok) return DEV_CONFIG;
    const value: unknown = await response.json();
    return isConfig(value) ? value : DEV_CONFIG;
  } catch {
    return DEV_CONFIG;
  }
}

/** The api origin to call: the configured one, or the page's own. */
export function apiBase(
  config: RuntimeConfig,
  pageOrigin: string,
  native: boolean,
): string {
  if (config.apiUrl !== "") return config.apiUrl;
  return native ? LOCAL_API : pageOrigin;
}
