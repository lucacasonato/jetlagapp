// Which versions of the mirror stay in the bucket: the newest `keep`
// sequences, and always the one `osm/current.json` names.
import { MIRROR_VERSIONED_PREFIXES } from "@jetlag/maps-protocol";

/** The sequence a versioned key belongs to, or undefined for other keys. */
export function sequenceOfKey(key: string): number | undefined {
  for (const prefix of MIRROR_VERSIONED_PREFIXES) {
    if (!key.startsWith(prefix)) continue;
    const m = /^(\d+)\//.exec(key.slice(prefix.length));
    return m ? Number(m[1]) : undefined;
  }
  return undefined;
}

/** The keys to delete so that `keep` versions (and `current`) are left. */
export function pruneKeys(
  keys: readonly string[],
  current: number,
  keep: number,
): string[] {
  const sequences = new Set<number>();
  for (const key of keys) {
    const s = sequenceOfKey(key);
    if (s !== undefined) sequences.add(s);
  }
  const kept = new Set(
    [...sequences].filter((s) => s <= current).sort((a, b) => b - a).slice(
      0,
      Math.max(1, keep),
    ),
  );
  kept.add(current);
  // A version newer than current is being written by another run: leave it.
  for (const s of sequences) if (s > current) kept.add(s);
  return keys.filter((key) => {
    const s = sequenceOfKey(key);
    return s !== undefined && !kept.has(s);
  });
}
