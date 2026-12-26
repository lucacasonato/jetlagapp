// Downloads offline packs into OPFS (05 §4.6.6, SPK-S2): resumable, verified
// per chunk, one connection. The page holds the download: the web has no
// background transfer, so a closed tab pauses it and the next `download` call
// continues from the last verified chunk.
import type { PackManifest, PackStatus, PackStorage } from "@jetlag/bridge";
import {
  collectGarbage,
  deleteFile,
  fileHandle,
  fileNameOf,
  fileSize,
  isFileName,
  isVersionId,
  readState,
  readVersion,
  removeVersion,
  type StorageLike,
  writeState,
  writeVersion,
} from "./store.ts";

/** `problemCode` of a failed download. */
export type PackProblem =
  | "invalid_manifest"
  | "manifest_expired"
  | "insufficient_storage"
  | "hash_mismatch"
  | "short_body"
  | "http_error"
  | "network"
  | "storage";

class PackError extends Error {
  readonly code: PackProblem;
  constructor(code: PackProblem, message: string) {
    super(message);
    this.code = code;
  }
}

export interface PackDownloaderOptions {
  storage: StorageLike;
  fetch: (
    url: string,
    init?: { headers?: Record<string, string>; signal?: AbortSignal },
  ) => Promise<Response>;
  /** Lower-case hex SHA-256. */
  sha256: (data: ArrayBuffer) => Promise<string>;
  now: () => Temporal.Instant;
  /** The page's origin: `baseUrl` is `<origin>/_packs/<id>/`. */
  origin: string;
  /** Path the worker serves packs on. */
  packsPath: string;
}

interface Entry {
  status: PackStatus;
  abort: AbortController;
  names: Set<string>;
}

type FileSpec = PackManifest["files"][number];

const failed = (error: unknown): PackProblem =>
  error instanceof PackError
    ? error.code
    : error instanceof TypeError
    ? "network"
    : "storage";

export class PackDownloader {
  readonly #o: PackDownloaderOptions;
  readonly #active = new Map<string, Entry>();
  readonly #failures = new Map<string, PackStatus>();

  constructor(options: PackDownloaderOptions) {
    this.#o = options;
  }

  async status(mapVersionId: string): Promise<PackStatus> {
    const active = this.#active.get(mapVersionId);
    if (active !== undefined) return { ...active.status };
    const marker = await readVersion(this.#o.storage, mapVersionId);
    if (marker !== undefined) {
      return {
        mapVersionId,
        state: "complete",
        bytesDownloaded: marker.bytes,
        totalBytes: marker.bytes,
      };
    }
    return this.#failures.get(mapVersionId) ?? {
      mapVersionId,
      state: "absent",
      bytesDownloaded: 0,
      totalBytes: 0,
    };
  }

  baseUrl(mapVersionId: string): string {
    return `${this.#o.origin}${this.#o.packsPath}${mapVersionId}/`;
  }

  async storage(): Promise<PackStorage> {
    const { usage = 0, quota = 0 } = await this.#o.storage.estimate();
    return { used: usage, free: Math.max(0, quota - usage) };
  }

  /**
   * Starts the download and returns. `status` shows how it goes. Calling it
   * for a pack that is complete or running does nothing.
   */
  download(manifest: PackManifest): Promise<void> {
    const id = manifest.mapVersionId;
    if (this.#active.has(id)) return Promise.resolve();
    const files = this.#uniqueFiles(manifest);
    const totalBytes = files?.reduce((n, f) => n + f.bytes, 0) ?? 0;
    const entry: Entry = {
      status: {
        mapVersionId: id,
        state: "queued",
        bytesDownloaded: 0,
        totalBytes,
      },
      abort: new AbortController(),
      names: new Set(files?.map((f) => fileNameOf(f.path))),
    };
    this.#failures.delete(id);
    this.#active.set(id, entry);
    void this.#run(manifest, files, entry);
    return Promise.resolve();
  }

  /** Stops a running download and deletes the files no other pack uses. */
  async remove(mapVersionId: string): Promise<void> {
    const active = this.#active.get(mapVersionId);
    if (active !== undefined) {
      active.abort.abort();
      this.#active.delete(mapVersionId);
    }
    this.#failures.delete(mapVersionId);
    await removeVersion(this.#o.storage, mapVersionId, this.#writing());
  }

  /** Names a running download is still writing. */
  #writing(): Set<string> {
    const names = new Set<string>();
    for (const entry of this.#active.values()) {
      for (const name of entry.names) names.add(name);
    }
    return names;
  }

  /** The manifest's files by name, or `undefined` if one is not safe to store. */
  #uniqueFiles(manifest: PackManifest): FileSpec[] | undefined {
    if (!isVersionId(manifest.mapVersionId)) return undefined;
    const seen = new Map<string, FileSpec>();
    for (const file of manifest.files) {
      const name = fileNameOf(file.path);
      if (!isFileName(name)) return undefined;
      if (!seen.has(name)) seen.set(name, file);
    }
    return [...seen.values()];
  }

  async #run(
    manifest: PackManifest,
    files: FileSpec[] | undefined,
    entry: Entry,
  ): Promise<void> {
    const id = manifest.mapVersionId;
    try {
      if (files === undefined) {
        throw new PackError("invalid_manifest", "unsafe file name");
      }
      if (await readVersion(this.#o.storage, id) !== undefined) {
        entry.status = {
          ...entry.status,
          state: "complete",
          bytesDownloaded: entry.status.totalBytes,
        };
        return;
      }
      await this.#fetchAll(manifest, files, entry);
      if (entry.abort.signal.aborted) return;
      entry.status = { ...entry.status, state: "verifying" };
      await this.#verify(files);
      await writeVersion(this.#o.storage, {
        mapVersionId: id,
        files: files.map((f) => fileNameOf(f.path)),
        bytes: entry.status.totalBytes,
      });
      entry.status = {
        ...entry.status,
        state: "complete",
        bytesDownloaded: entry.status.totalBytes,
      };
    } catch (error) {
      if (entry.abort.signal.aborted) return;
      const problem = failed(error);
      this.#failures.set(id, {
        ...entry.status,
        state: "failed",
        problemCode: problem,
      });
    } finally {
      if (this.#active.get(id) === entry) {
        this.#active.delete(id);
      }
    }
  }

  async #fetchAll(
    manifest: PackManifest,
    files: FileSpec[],
    entry: Entry,
  ): Promise<void> {
    const { storage } = this.#o;
    if (
      Temporal.Instant.compare(
        Temporal.Instant.from(manifest.expiresAt),
        this.#o.now(),
      ) <= 0
    ) {
      throw new PackError("manifest_expired", "the download links expired");
    }
    // Asked for when a download starts: a persisted origin keeps the pack when
    // the browser is short of space. Not awaited: Firefox shows a prompt and
    // answers when the person does, and the download must not wait for that.
    void storage.persist?.().catch(() => false);

    const todo: FileSpec[] = [];
    let done = 0;
    for (const file of files) {
      const state = await readState(storage, fileNameOf(file.path));
      if (state.done && await this.#sizeOf(file) === file.bytes) {
        done += file.bytes;
      } else {
        todo.push(file);
      }
    }
    const { free } = await this.storage();
    const need = todo.reduce((n, f) => n + f.bytes, 0);
    if (need > free) {
      throw new PackError("insufficient_storage", `${need} > ${free}`);
    }
    entry.status = {
      ...entry.status,
      state: "downloading",
      bytesDownloaded: done,
    };
    for (const file of todo) {
      await this.#fetchFile(file, entry, done);
      done += file.bytes;
      entry.status = { ...entry.status, bytesDownloaded: done };
    }
  }

  #sizeOf(file: FileSpec): Promise<number> {
    return fileSize(this.#o.storage, fileNameOf(file.path));
  }

  /** Downloads what is missing of one file. `base` is what the pack has so far. */
  async #fetchFile(
    file: FileSpec,
    entry: Entry,
    base: number,
  ): Promise<void> {
    const { storage, fetch, sha256 } = this.#o;
    const name = fileNameOf(file.path);
    const chunkBytes = file.chunk?.bytes ?? file.bytes;
    const hashes = file.chunk?.sha256 ?? [file.sha256];
    const count = file.bytes === 0 ? 0 : hashes.length;
    const state = await readState(storage, name);
    // A file marked done that has the wrong size starts again. Otherwise
    // anything past the verified prefix is overwritten.
    let verified = state.done ? 0 : Math.min(state.chunks, count);
    if (state.done) await writeState(storage, name, { chunks: 0, done: false });
    const handle = await fileHandle(storage, name);
    let bytes = Math.min(verified * chunkBytes, file.bytes);
    if (count === 0) {
      // An empty file: create it and finish.
      const writable = await handle.createWritable();
      await writable.close();
    }
    for (let i = verified; i < count; i++) {
      const start = i * chunkBytes;
      const end = Math.min(start + chunkBytes, file.bytes) - 1;
      // A file of one chunk is fetched whole, without a Range header.
      const headers = count === 1
        ? undefined
        : { Range: `bytes=${start}-${end}` };
      const response = await fetch(file.url, {
        ...(headers === undefined ? {} : { headers }),
        signal: entry.abort.signal,
      });
      const accepted = count === 1
        ? response.status === 200
        : response.status === 206;
      if (!accepted) {
        throw new PackError("http_error", `${name}: HTTP ${response.status}`);
      }
      const data = await response.arrayBuffer();
      if (data.byteLength !== end - start + 1) {
        throw new PackError("short_body", `${name} chunk ${i}`);
      }
      if (await sha256(data) !== hashes[i]) {
        throw new PackError("hash_mismatch", `${name} chunk ${i}`);
      }
      // Safari: `seek()` then `write()`. `write({ type: "write", position })`
      // produced empty files (SPK-S2).
      const writable = await handle.createWritable({ keepExistingData: true });
      await writable.seek(start);
      await writable.write(data);
      await writable.close();
      verified = i + 1;
      await writeState(storage, name, { chunks: verified, done: false });
      bytes += data.byteLength;
      entry.status = {
        ...entry.status,
        bytesDownloaded: base + bytes,
      };
    }
    await writeState(storage, name, { chunks: verified, done: true });
  }

  /** Every file is whole and has its size, before the version is published. */
  async #verify(files: FileSpec[]): Promise<void> {
    for (const file of files) {
      const name = fileNameOf(file.path);
      const state = await readState(this.#o.storage, name);
      if (!state.done || await this.#sizeOf(file) !== file.bytes) {
        await deleteFile(this.#o.storage, name);
        throw new PackError("hash_mismatch", `${name}: wrong size`);
      }
    }
  }

  /** Deletes files no complete pack lists. For a start-up sweep. */
  async sweep(): Promise<void> {
    await collectGarbage(this.#o.storage, this.#writing());
  }
}
