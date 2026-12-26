// The app shell cache (05 §1.8). One cache per build, named by the build's
// version, filled completely before the worker installs. The page, its hashed
// assets and `config.json` of that build then answer offline, and a new build
// never mixes its files with the old one's.
//
// What the cache does not hold: the api, the pack files (served from OPFS,
// `packs.ts`), `/.well-known/` and the version file. Those go to the network
// untouched.
import type { CacheStorageLike } from "./scope.ts";

export const SHELL_PREFIX = "jl-shell-";
/** The page every route answers with (the adapter's fallback). */
export const SHELL_PAGE = "/index.html";
export const CONFIG_PATH = "/config.json";

const NETWORK_ONLY = [
  "/v1/",
  "/healthz",
  "/readyz",
  "/internal/",
  "/.well-known/",
  "/_app/version.json",
];

const PRECACHE_PARALLEL = 8;

/**
 * The files to cache from the build manifest, whose paths have no leading
 * slash. A `.woff` next to its `.woff2` is skipped: every browser the app
 * supports takes the `.woff2`.
 */
export function shellFiles(paths: readonly string[]): string[] {
  const all = new Set(paths.map((p) => (p.startsWith("/") ? p : `/${p}`)));
  return [...all].filter((p) =>
    !p.endsWith(".map") &&
    !(p.endsWith(".woff") && all.has(`${p}2`))
  );
}

/**
 * The same-origin files the page itself names (`src` and `href`). The build's
 * manifest is made before `finish-build.ts` moves the bootstrap script out of
 * the page into `/_app/immutable/boot.<hash>.js`, so only the page knows it.
 */
export function pageFiles(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/\b(?:src|href)="(\/[^"#?]+)"/g)) {
    const path = match[1]!;
    if (path.startsWith("/_app/")) found.add(path);
  }
  return [...found];
}

export interface ShellBuild {
  /** `version` of the build (`$app/env`). Names the cache. */
  version: string;
  /** Paths of the build's files: hashed assets and static files. */
  files: readonly string[];
}

export interface ShellEnv {
  caches: CacheStorageLike;
  /** Network fetch. `reload` skips the HTTP cache. */
  fetch(
    request: Request | string,
    init?: { cache: "reload" },
  ): Promise<Response>;
  origin: string;
}

export const shellCacheName = (version: string) => `${SHELL_PREFIX}${version}`;

/** `bundleId` of a `config.json` body, or `null` for anything else. */
export function bundleIdOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const id = (value as { bundleId?: unknown }).bundleId;
  return typeof id === "string" ? id : null;
}

async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) await run(items[next++]!);
    },
  );
  await Promise.all(workers);
}

async function fetchFresh(env: ShellEnv, path: string): Promise<Response> {
  const response = await env.fetch(new Request(new URL(path, env.origin)), {
    cache: "reload",
  });
  // A redirect or an error page in the cache would be served as the file.
  if (!response.ok || response.redirected) {
    throw new Error(`precache: ${path} answered ${response.status}`);
  }
  return response;
}

/**
 * Fills this build's cache. All or nothing: when one file fails, the cache is
 * deleted and the install fails, so the running worker (and its files) stays.
 */
export async function precacheShell(
  env: ShellEnv,
  build: ShellBuild,
): Promise<void> {
  const name = shellCacheName(build.version);
  const cache = await env.caches.open(name);
  try {
    // The page first: the files it names are cached with the manifest's.
    const page = (await cache.match(SHELL_PAGE)) ??
      await fetchFresh(env, SHELL_PAGE);
    const html = await page.clone().text();
    await cache.put(SHELL_PAGE, page);
    const paths = [...new Set([...build.files, ...pageFiles(html)])];
    await mapLimit(paths, PRECACHE_PARALLEL, async (path) => {
      if (await cache.match(path)) return;
      await cache.put(path, await fetchFresh(env, path));
    });
    // The settings of this build. A deploy without one (a dev server) still
    // works: the page falls back to its defaults.
    try {
      await cache.put(CONFIG_PATH, await fetchFresh(env, CONFIG_PATH));
    } catch {
      // Not fatal.
    }
  } catch (error) {
    await env.caches.delete(name);
    throw error;
  }
}

/** Deletes the shell caches of other builds. */
export async function pruneShells(
  caches: CacheStorageLike,
  version: string,
): Promise<void> {
  const keep = shellCacheName(version);
  for (const name of await caches.keys()) {
    if (name.startsWith(SHELL_PREFIX) && name !== keep) {
      await caches.delete(name);
    }
  }
}

export interface ShellHandler {
  /** The response for a request, or `undefined` to leave it to the browser. */
  handle(request: Request): Promise<Response> | undefined;
  /** The bundle id of the config this shell was installed with. */
  bundleId(): Promise<string | null>;
}

export interface ShellHandlerOptions {
  env: ShellEnv;
  build: ShellBuild;
  /** `config.json` from the network names another bundle: look for an update. */
  onNewerBundle(): void;
}

export function createShellHandler(options: ShellHandlerOptions): ShellHandler {
  const { env, build } = options;
  const precached = new Set(build.files);
  const name = shellCacheName(build.version);

  const open = () => env.caches.open(name);

  async function installedBundleId(): Promise<string | null> {
    const stored = await (await open()).match(CONFIG_PATH);
    if (stored === undefined) return null;
    try {
      return bundleIdOf(await stored.clone().json());
    } catch {
      return null;
    }
  }

  async function navigation(request: Request): Promise<Response> {
    const stored = await (await open()).match(SHELL_PAGE);
    return stored ?? env.fetch(request);
  }

  // The network answers when there is one, so a settings change or a new
  // bundle shows up at once. Offline, the build's own file answers.
  async function config(request: Request): Promise<Response> {
    try {
      const response = await env.fetch(
        new Request(request, { cache: "no-store" }),
      );
      if (response.ok) {
        const latest = bundleIdOf(
          await response.clone().json().catch(() => null),
        );
        const mine = await installedBundleId();
        if (latest !== null && mine !== null && latest !== mine) {
          options.onNewerBundle();
        }
        return response;
      }
    } catch {
      // Offline.
    }
    const stored = await (await open()).match(CONFIG_PATH);
    return stored ?? Response.error();
  }

  async function asset(request: Request, path: string): Promise<Response> {
    const cache = await open();
    const stored = await cache.match(path);
    if (stored !== undefined) return stored;
    const response = await env.fetch(request);
    // A hashed file never changes, so one that is missing from the list (a
    // chunk the manifest did not know) is safe to keep.
    if (response.ok && path.startsWith("/_app/immutable/")) {
      await cache.put(path, response.clone());
    }
    return response;
  }

  return {
    handle(request) {
      if (request.method !== "GET") return undefined;
      const url = new URL(request.url);
      if (url.origin !== env.origin) return undefined;
      const path = url.pathname;
      if (NETWORK_ONLY.some((prefix) => path.startsWith(prefix))) {
        return undefined;
      }
      if (path === CONFIG_PATH) return config(request);
      // The browser asks for a part of a file only for media. Not ours.
      if (request.headers.has("range")) return undefined;
      if (precached.has(path) || path.startsWith("/_app/immutable/")) {
        return asset(request, path);
      }
      if (request.mode === "navigate") return navigation(request);
      return undefined;
    },
    bundleId: installedBundleId,
  };
}
