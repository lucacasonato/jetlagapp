import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { encrypt } from "./age.ts";
import { snapshotDatabase } from "./snapshot.ts";
import { stateHash, stateHashOf } from "./state-hash.ts";
import type { ObjectStore } from "./store.ts";

/** The newest objects that pruning never removes, whatever their age. */
const KEEP_NEWEST = 3;

export interface Manifest {
  version: 1;
  /** Database name, for example `main`. */
  name: string;
  createdAt: string;
  /** State hash of the plaintext snapshot (see `state-hash.ts`). */
  stateHash: string;
  userVersion: number;
  /** How the snapshot was made (see `snapshot.ts`). */
  snapshot: "vacuum" | "backup";
  plainBytes: number;
  cipherBytes: number;
}

export interface OffsiteOptions {
  /** Database file to snapshot. Must not change while the job runs. */
  source: string;
  name: string;
  store: ObjectStore;
  /** Key prefix, with trailing slash. */
  prefix: string;
  recipients: readonly string[];
  now: Temporal.Instant;
  retention: Temporal.Duration;
  /** Empty directory for the plaintext snapshot. Removed when done. */
  scratchDir: string;
}

export interface OffsiteResult {
  key: string;
  manifestKey: string;
  manifest: Manifest;
  pruned: string[];
}

/** `20261223T020000Z`: sortable and safe in keys. */
export function stamp(instant: Temporal.Instant): string {
  return instant.toZonedDateTimeISO("UTC").toPlainDateTime().toString({
    smallestUnit: "second",
  }).replaceAll("-", "").replaceAll(":", "") + "Z";
}

export function objectKey(
  prefix: string,
  name: string,
  instant: Temporal.Instant,
  suffix: "db.age" | "json",
): string {
  return `${prefix}${name}-${stamp(instant)}.${suffix}`;
}

const KEY_PATTERN = /-(\d{8})T(\d{6})Z\.(?:db\.age|json)$/;

/** The time in a key made by `objectKey`, or `null` for any other key. */
export function keyInstant(key: string): Temporal.Instant | null {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  const [, date, time] = match;
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` +
    `T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}Z`;
  try {
    return Temporal.Instant.from(iso);
  } catch {
    return null;
  }
}

const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/**
 * `VACUUM INTO` a snapshot of `source`, encrypts it with age, uploads it with
 * a small manifest and removes copies older than the retention. Fails without
 * uploading if the snapshot doesn't pass `integrity_check` or doesn't hash
 * like the source.
 */
export async function offsiteBackup(
  options: OffsiteOptions,
): Promise<OffsiteResult> {
  const { store, prefix, name, now } = options;
  await Deno.mkdir(options.scratchDir, { recursive: true });
  const snapshotPath = `${options.scratchDir}/${name}.snapshot.db`;
  await removeDatabaseFiles(snapshotPath);

  const sourceHash = stateHash(options.source);
  const method = await snapshotDatabase(options.source, snapshotPath);

  try {
    const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
    let snapshotHash;
    try {
      const check = snapshot.prepare("PRAGMA integrity_check").all() as {
        integrity_check: string;
      }[];
      if (check.length !== 1 || check[0].integrity_check !== "ok") {
        throw new Error(
          `${name}: integrity_check failed: ${JSON.stringify(check)}`,
        );
      }
      snapshotHash = stateHashOf(snapshot);
    } finally {
      snapshot.close();
    }
    if (snapshotHash.hash !== sourceHash.hash) {
      throw new Error(
        `${name}: snapshot hash ${snapshotHash.hash} differs from source ` +
          `${sourceHash.hash}. The source changed while it was copied.`,
      );
    }

    const plain = await Deno.readFile(snapshotPath);
    const cipher = await encrypt(plain, options.recipients);
    const key = objectKey(prefix, name, now, "db.age");
    const manifestKey = objectKey(prefix, name, now, "json");
    const manifest: Manifest = {
      version: 1,
      name,
      createdAt: now.toString({ smallestUnit: "second" }),
      stateHash: snapshotHash.hash,
      userVersion: snapshotHash.userVersion,
      snapshot: method,
      plainBytes: plain.byteLength,
      cipherBytes: cipher.byteLength,
    };

    await store.put(key, cipher);
    const stored = await store.get(key);
    if (sha256(stored) !== sha256(cipher)) {
      throw new Error(`${key}: the stored object differs from what was sent`);
    }
    // The manifest goes last: a copy without one is an unfinished upload.
    await store.put(
      manifestKey,
      new TextEncoder().encode(JSON.stringify(manifest, null, 2) + "\n"),
      "application/json",
    );

    const pruned = await prune(store, prefix, name, now, options.retention);
    return { key, manifestKey, manifest, pruned };
  } finally {
    await removeDatabaseFiles(snapshotPath);
  }
}

async function removeDatabaseFiles(path: string): Promise<void> {
  for (const suffix of ["", "-wal", "-shm"]) {
    await Deno.remove(path + suffix).catch(() => {});
  }
}

/** Removes objects of `name` older than `retention`, keeping the newest few. */
export async function prune(
  store: ObjectStore,
  prefix: string,
  name: string,
  now: Temporal.Instant,
  retention: Temporal.Duration,
): Promise<string[]> {
  const cutoff = now.subtract(retention);
  const dated = (await store.list(`${prefix}${name}-`)).flatMap((key) => {
    const at = keyInstant(key);
    return at ? [{ key, at }] : [];
  });
  const newest = [...new Set(dated.map((entry) => stamp(entry.at)))].sort()
    .slice(-KEEP_NEWEST);
  const removed: string[] = [];
  for (const { key, at } of dated) {
    if (Temporal.Instant.compare(at, cutoff) >= 0) continue;
    if (newest.includes(stamp(at))) continue;
    await store.delete(key);
    removed.push(key);
  }
  return removed;
}

/** Finds the newest manifest of `name`, or `null`. */
export async function latestManifest(
  store: ObjectStore,
  prefix: string,
  name: string,
): Promise<{ key: string; manifest: Manifest } | null> {
  const keys = (await store.list(`${prefix}${name}-`)).filter((key) =>
    key.endsWith(".json") && keyInstant(key)
  );
  const key = keys.at(-1);
  if (!key) return null;
  const manifest = JSON.parse(
    new TextDecoder().decode(await store.get(key)),
  ) as Manifest;
  return { key, manifest };
}
