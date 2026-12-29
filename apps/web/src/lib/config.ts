// The settings a build carries as data (`config.json`, written by
// `scripts/finish-build.ts`). The same bundle runs on the Website and in the
// shells, so the api address is not compiled in (05 §1.5).
import { allowsTestTools } from "../build/app-env.ts";
import type { RuntimeConfig, SocialConfig } from "../build/deploy.ts";

export type { RuntimeConfig, SocialConfig };

/** What a page without a `config.json` (`pnpm dev`) uses. */
export const DEV_CONFIG: RuntimeConfig = {
  apiUrl: "",
  bundleId: "dev",
  appEnv: "local",
  // The dev issuer of `pnpm dev:stack` (05 §17.4).
  social: { devIssuerUrl: "http://localhost:8444" },
};

/**
 * Whether this page may simulate its location: the build has the simulator in
 * it (`built`, from the `define` of `vite.config.ts`: local and staging builds
 * only) and its `config.json` says local or staging. Both must hold, so a
 * production config switches it off even in a bundle that has it, and a
 * production bundle does not have it to switch on.
 */
export function simulatedLocationOn(
  config: RuntimeConfig,
  built: boolean,
): boolean {
  return built && allowsTestTools(config.appEnv);
}

/** The api of the local stack, for a shell that has no address of its own. */
export const LOCAL_API = "https://localhost:8443";

function isConfig(value: unknown): value is RuntimeConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v["apiUrl"] === "string" && typeof v["bundleId"] === "string";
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
