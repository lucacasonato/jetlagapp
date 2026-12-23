// The app's own live-update bookkeeping (05 §1.5). The plugin's blocklist only
// works with Capawesome Cloud, so the bad-bundle list lives here and is sent to
// the manifest endpoint as `exclude`. Bundles are served from the same origin
// as the built-in one, so this storage survives bundle changes.

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** At most this many bad ids are remembered and sent, newest kept. */
export const MAX_BAD_BUNDLES = 20;

const BAD_KEY = "jetlag.liveUpdate.bad";
const GOOD_KEY = "jetlag.liveUpdate.lastGood";

export interface LiveUpdateState {
  badBundles(): string[];
  addBadBundle(bundleId: string): void;
  /** The newest bundle that called `ready()`, or null. */
  lastGood(): string | null;
  setLastGood(bundleId: string | null): void;
}

/**
 * Storage can be unavailable or throw (private windows, blocked site data).
 * Then the lists are empty and writes are dropped: updates still work, only
 * the restore of the last good bundle and the exclude list are lost.
 */
export function createLiveUpdateState(
  storage: KeyValueStorage | null,
): LiveUpdateState {
  const read = (key: string): string | null => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key: string, value: string): void => {
    try {
      storage?.setItem(key, value);
    } catch {
      // Best effort.
    }
  };

  const badBundles = (): string[] => {
    try {
      const value: unknown = JSON.parse(read(BAD_KEY) ?? "[]");
      return Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  };

  return {
    badBundles,
    addBadBundle(bundleId) {
      const bad = badBundles().filter((id) => id !== bundleId);
      bad.push(bundleId);
      write(BAD_KEY, JSON.stringify(bad.slice(-MAX_BAD_BUNDLES)));
    },
    lastGood: () => read(GOOD_KEY) || null,
    setLastGood: (bundleId) => write(GOOD_KEY, bundleId ?? ""),
  };
}
