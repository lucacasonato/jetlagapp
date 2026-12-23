// Path scoping for the rules. Rules look at the file they are linting and do
// nothing outside their scope, so one plugin can be enabled for the whole repo.

/** Code that must be deterministic: no `Date`, `Math.random`, epoch numbers. */
const DETERMINISTIC = [
  "packages/rules/",
  "packages/time/",
  "packages/geo/",
  "server/",
];

/** Code where a coordinate must never reach a log call. */
const NO_GEO_LOGS = ["packages/", "server/"];

/** UI code: no visible literals, no raw styles. */
const UI = ["packages/ui/", "apps/web/", "apps/gallery/"];

/** View modules (V2-17): they may not import the client, the bridge or the API. */
const VIEWS = ["packages/ui/"];

/**
 * Returns the path relative to the repo root, using the leftmost top-level
 * marker (`packages/x/`, `apps/x/`, `tools/x/`, `server/`) in the path. Works
 * for absolute paths from `deno lint` and for relative fixture paths in tests.
 */
export function repoPath(filename: string): string {
  const path = filename.replaceAll("\\", "/");
  const match = /(?:^|\/)((?:packages|apps|tools)\/[^/]+\/|server\/)/.exec(
    path,
  );
  if (match === null) return path;
  return path.slice(match.index + match[0].length - match[1].length);
}

function inScope(filename: string, prefixes: string[]): boolean {
  const path = repoPath(filename);
  return prefixes.some((prefix) => path.startsWith(prefix));
}

export function isTestFile(filename: string): boolean {
  return /\.(test|spec)\.(?:[cm]?[jt]sx?|svelte)$/.test(filename);
}

export const isDeterministicScope = (filename: string): boolean =>
  inScope(filename, DETERMINISTIC);

export const isNoGeoLogsScope = (filename: string): boolean =>
  inScope(filename, NO_GEO_LOGS);

export const isViewScope = (filename: string): boolean =>
  inScope(filename, VIEWS);

export const isUiScope = (filename: string): boolean =>
  inScope(filename, UI) && !isTestFile(filename);
