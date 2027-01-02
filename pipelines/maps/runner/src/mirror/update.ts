// One run of the mirror (`maps-pipeline osm-update`, 02 §2.2.1): bring the
// full planet on the volume to the newest daily diff, filter it, cut the
// pieces, publish them under a new sequence and prune old versions.
//
//   1. Lock the volume: one run at a time.
//   2. No planet on the volume: take the bucket's copy, else the newest
//      weekly planet from AWS Open Data (checked against its md5). Its
//      sequence is the newest daily state not after its header timestamp.
//   3. Apply the daily diffs after it to the full planet, a few days per
//      `osmium apply-changes` (the changes are held in memory). The diffs go
//      to the unfiltered file: a way's new nodes would be missing from a
//      filtered one.
//   4. Filter, cut, upload (pieces, manifest, then `osm/current.json`).
//   5. Delete all but the newest `keep` versions.
import { createHash } from "node:crypto";
import {
  MIRROR_VERSIONED_PREFIXES,
  MirrorCurrent,
  mirrorKeys,
  type MirrorPiece,
  type PiecesManifest,
} from "@jetlag/maps-protocol";
import type { Fields } from "../log.ts";
import type { ObjectStore } from "../store.ts";
import { COMPLETE_RELATIONS, cutPieces } from "./cut.ts";
import { filterSha256, MIRROR_FILTER } from "./filter.ts";
import { fetchPlanet } from "./planet.ts";
import { catchUp, type ReplicationClient } from "./replication.ts";
import { tileBox, tileId } from "./tiles.ts";
import type { MirrorHeader, MirrorTools } from "./tools.ts";
import { pruneKeys } from "./versions.ts";

export interface MirrorOptions {
  /** The volume's directory for the planet and scratch files. */
  dir: string;
  /** AWS Open Data bucket URL (or a directory) of the weekly planets. */
  planetBase: string;
  /** Base URL of the daily replication, as written into the headers. */
  replicationBase: string;
  maxPieceBytes: number;
  maxZoom: number;
  /** Boxes per `osmium extract` pass: about 4 GB of memory each. */
  boxesPerPass?: number;
  /** Versions kept in the bucket. */
  keep: number;
  /** Diffs per `apply-changes`. */
  batch: number;
  /** Upload the full planet too (restores a lost volume without AWS). */
  uploadPlanet: boolean;
}

export interface MirrorDeps {
  store: ObjectStore;
  tools: MirrorTools;
  replication: ReplicationClient;
  now: () => Temporal.Instant;
  log: (event: string, data?: Fields) => void;
  fetchFn?: typeof fetch;
}

export interface LocalState {
  sequence: number;
  timestamp: string;
}

export interface MirrorResult {
  sequence: number;
  timestamp: string;
  applied: number[];
  published: boolean;
  pieces: number;
  piecesBytes: number;
  filteredBytes: number;
  pruned: number;
  /** Milliseconds per phase. */
  timings: Record<string, number>;
}

/** A run that holds the lock longer than this is dead: its lock is taken. */
const STALE_LOCK_MS = 20 * 60 * 60 * 1000;

export class LockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LockedError";
  }
}

/**
 * Takes `path` as a lock file (created exclusively). A lock older than
 * `STALE_LOCK_MS` is left by a run that died, and is taken over.
 */
export async function acquireLock(
  path: string,
  now: () => Temporal.Instant,
): Promise<() => Promise<void>> {
  const body = JSON.stringify({
    pid: Deno.pid,
    startedAt: now().toString(),
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await Deno.writeTextFile(path, body, { createNew: true });
      return () => Deno.remove(path).catch(() => {});
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
      let startedAt: Temporal.Instant | undefined;
      try {
        startedAt = Temporal.Instant.from(
          (JSON.parse(await Deno.readTextFile(path)) as { startedAt: string })
            .startedAt,
        );
      } catch {
        startedAt = undefined;
      }
      const age = startedAt === undefined
        ? Infinity
        : now().since(startedAt).total({ unit: "milliseconds" });
      if (age < STALE_LOCK_MS) {
        throw new LockedError(`another update holds ${path}`);
      }
      await Deno.remove(path).catch(() => {});
    }
  }
  throw new LockedError(`could not take ${path}`);
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await Deno.readTextFile(path)) as T;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

/** Runs `fn` over `items`, `n` at a time. */
async function pool<T, R>(
  items: readonly T[],
  n: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** The bucket's current version, if there is a valid one. */
export async function readCurrent(
  store: ObjectStore,
): Promise<MirrorCurrent | undefined> {
  const bytes = await store.get(mirrorKeys.current);
  if (!bytes) return undefined;
  const parsed = MirrorCurrent.safeParse(
    JSON.parse(new TextDecoder().decode(bytes)),
  );
  return parsed.success ? parsed.data : undefined;
}

export async function runMirrorUpdate(
  options: MirrorOptions,
  deps: MirrorDeps,
): Promise<MirrorResult> {
  const { store, tools, replication, now, log } = deps;
  const dir = options.dir.replace(/\/+$/, "");
  await Deno.mkdir(dir, { recursive: true });
  const release = await acquireLock(`${dir}/update.lock`, now);
  const timings: Record<string, number> = {};
  const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t = performance.now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round(performance.now() - t);
      log("mirror.phase", { phase: name, ms: timings[name] });
    }
  };
  try {
    const planet = `${dir}/planet.osm.pbf`;
    const statePath = `${dir}/state.json`;
    const writeState = (s: LocalState) =>
      Deno.writeTextFile(`${statePath}.new`, JSON.stringify(s)).then(() =>
        Deno.rename(`${statePath}.new`, statePath)
      );
    let local = await exists(planet)
      ? await readJson<LocalState>(statePath)
      : undefined;
    const current = await readCurrent(store);

    // 2. A planet to start from.
    if (local === undefined) {
      local = await timed("bootstrap", async () => {
        const download = `${dir}/planet.download.osm.pbf`;
        if (current?.planet !== undefined) {
          log("mirror.bootstrap", { from: "bucket", key: current.planet.key });
          if (
            await store.downloadTo(current.planet.key, download) &&
            (await Deno.stat(download)).size === current.planet.bytes
          ) {
            await Deno.rename(download, planet);
            return {
              sequence: current.sequence,
              timestamp: current.timestamp,
            };
          }
        }
        log("mirror.bootstrap", { from: options.planetBase });
        const got = await fetchPlanet(options.planetBase, download, {
          ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
          onProgress: (() => {
            let last = 0;
            return (bytes: number, total: number) => {
              if (bytes - last < 4 * 1024 ** 3 && bytes !== total) return;
              last = bytes;
              log("mirror.bootstrap.progress", { bytes, total });
            };
          })(),
        });
        const header = await tools.header(download);
        if (header.timestamp === undefined) {
          throw new Error("the planet has no replication timestamp");
        }
        const state = await replication.sequenceAt(
          Temporal.Instant.from(header.timestamp),
        );
        log("mirror.bootstrap.planet", {
          key: got.key,
          bytes: got.bytes,
          md5: got.md5,
          headerTimestamp: header.timestamp,
          sequence: state.sequence,
        });
        await Deno.rename(download, planet);
        return {
          sequence: state.sequence,
          timestamp: state.timestamp.toString(),
        };
      });
      await writeState(local);
    }

    // 3. The diffs since.
    const latest = await replication.latest();
    const applied: number[] = [];
    const diffs = `${dir}/diffs`;
    for (
      const batch of catchUp(local.sequence, latest.sequence, options.batch)
    ) {
      await timed(`apply ${batch[0]}-${batch.at(-1)}`, async () => {
        await Deno.mkdir(diffs, { recursive: true });
        const files: string[] = [];
        for (const seq of batch) {
          const path = `${diffs}/${seq}.osc.gz`;
          const bytes = await replication.download(seq, path);
          log("mirror.diff", { sequence: seq, bytes });
          files.push(path);
        }
        const last = await replication.state(batch.at(-1)!);
        const header: MirrorHeader = {
          sequence: last.sequence,
          timestamp: last.timestamp.toString(),
          baseUrl: options.replicationBase,
        };
        const next = `${dir}/planet.next.osm.pbf`;
        await tools.applyChanges(planet, files, next, header);
        await Deno.rename(next, planet);
        local = { sequence: last.sequence, timestamp: header.timestamp };
        await writeState(local);
        await Deno.remove(diffs, { recursive: true });
        applied.push(...batch);
      });
    }
    const seq = local!.sequence;
    const timestamp = local!.timestamp;
    const header: MirrorHeader = {
      sequence: seq,
      timestamp,
      baseUrl: options.replicationBase,
    };

    if (current?.sequence === seq) {
      log("mirror.up_to_date", { sequence: seq });
      return {
        sequence: seq,
        timestamp,
        applied,
        published: false,
        pieces: current.pieceCount,
        piecesBytes: current.piecesBytes,
        filteredBytes: current.filtered.bytes,
        pruned: 0,
        timings,
      };
    }

    // 4. Filter and cut.
    const filtered = `${dir}/filtered.osm.pbf`;
    const piecesDir = `${dir}/pieces`;
    await Deno.remove(piecesDir, { recursive: true }).catch(() => {});
    await timed(
      "filter",
      () => tools.tagsFilter(planet, filtered, MIRROR_FILTER, header),
    );
    const filteredBytes = (await Deno.stat(filtered)).size;
    const leaves = await timed("cut", () =>
      cutPieces(
        filtered,
        piecesDir,
        {
          maxBytes: options.maxPieceBytes,
          maxZoom: options.maxZoom,
          ...(options.boxesPerPass === undefined
            ? {}
            : { boxesPerPass: options.boxesPerPass }),
        },
        tools,
        header,
        log,
      ));

    const pieces: MirrorPiece[] = await timed(
      "upload pieces",
      () =>
        pool(leaves, 8, async (leaf) => {
          const id = tileId(leaf.tile);
          const key = mirrorKeys.piece(seq, id);
          const sha256 = await sha256File(leaf.path);
          await store.putFile(key, leaf.path, "application/octet-stream");
          return {
            id,
            bbox: tileBox(leaf.tile),
            key,
            bytes: leaf.bytes,
            sha256,
          };
        }),
    );
    const manifest: PiecesManifest = {
      format: 1,
      sequence: seq,
      timestamp,
      createdAt: now().toString(),
      filterSha256: filterSha256(),
      completeRelations: [...COMPLETE_RELATIONS],
      pieces,
    };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const filteredFile = await timed("upload filtered", async () => {
      const key = mirrorKeys.filtered(seq);
      const sha256 = await sha256File(filtered);
      await store.putFile(key, filtered, "application/octet-stream");
      return { key, bytes: filteredBytes, sha256 };
    });
    const planetFile = options.uploadPlanet
      ? await timed("upload planet", async () => {
        const key = mirrorKeys.planet(seq);
        await store.putFile(key, planet, "application/octet-stream");
        return { key, bytes: (await Deno.stat(planet)).size };
      })
      : undefined;
    await store.putBytes(
      mirrorKeys.manifest(seq),
      manifestBytes,
      "application/json",
    );
    const piecesBytes = pieces.reduce((s, p) => s + p.bytes, 0);
    const next: MirrorCurrent = {
      format: 1,
      sequence: seq,
      timestamp,
      updatedAt: now().toString(),
      ...(planetFile === undefined ? {} : { planet: planetFile }),
      filtered: filteredFile,
      manifest: {
        key: mirrorKeys.manifest(seq),
        bytes: manifestBytes.byteLength,
        sha256: createHash("sha256").update(manifestBytes).digest("hex"),
      },
      pieceCount: pieces.length,
      piecesBytes,
    };
    // Last: builds switch to the new version only once all of it is there.
    await store.putBytes(
      mirrorKeys.current,
      new TextEncoder().encode(JSON.stringify(next)),
      "application/json",
    );
    log("mirror.published", {
      sequence: seq,
      pieces: pieces.length,
      piecesBytes,
      filteredBytes,
    });

    // 5. Prune.
    const pruned = await timed("prune", async () => {
      const keys: string[] = [];
      for (const prefix of MIRROR_VERSIONED_PREFIXES) {
        keys.push(...(await store.list(prefix)).map((o) => o.key));
      }
      const gone = pruneKeys(keys, seq, options.keep);
      await pool(gone, 8, (key) => store.delete(key));
      return gone.length;
    });
    await Deno.remove(piecesDir, { recursive: true }).catch(() => {});
    await Deno.remove(filtered).catch(() => {});
    return {
      sequence: seq,
      timestamp,
      applied,
      published: true,
      pieces: pieces.length,
      piecesBytes,
      filteredBytes,
      pruned,
      timings,
    };
  } finally {
    await release();
  }
}
