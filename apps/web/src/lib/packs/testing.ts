// An in-memory OPFS for tests (`StorageLike`). Behaves like the real one where
// the pack code depends on it: a writable keeps its changes until `close()`,
// `write()` goes at the cursor, and a missing entry throws.
import type {
  DirectoryLike,
  FileHandleLike,
  FileLike,
  StorageLike,
  WritableLike,
} from "./store.ts";

class NotFound extends Error {
  override name = "NotFoundError";
}

class MemFile {
  data: Uint8Array<ArrayBuffer> = new Uint8Array(0);
}

class MemWritable implements WritableLike {
  readonly #file: MemFile;
  readonly #name: string;
  readonly #log: string[];
  #buffer: Uint8Array<ArrayBuffer>;
  #position = 0;

  constructor(file: MemFile, name: string, keep: boolean, log: string[]) {
    this.#file = file;
    this.#name = name;
    this.#log = log;
    this.#buffer = keep ? file.data.slice() : new Uint8Array(0);
  }

  seek(position: number): Promise<void> {
    this.#log.push(`${this.#name} seek ${position}`);
    this.#position = position;
    return Promise.resolve();
  }

  async write(data: BufferSource | Blob): Promise<void> {
    const bytes = data instanceof Blob
      ? new Uint8Array(await data.arrayBuffer())
      : new Uint8Array(
        ArrayBuffer.isView(data) ? data.buffer : data,
        ArrayBuffer.isView(data) ? data.byteOffset : 0,
        data.byteLength,
      );
    this.#log.push(`${this.#name} write ${bytes.length}`);
    const end = this.#position + bytes.length;
    if (end > this.#buffer.length) {
      const grown = new Uint8Array(end);
      grown.set(this.#buffer);
      this.#buffer = grown;
    }
    this.#buffer.set(bytes, this.#position);
    this.#position = end;
  }

  close(): Promise<void> {
    this.#file.data = this.#buffer;
    return Promise.resolve();
  }
}

class MemHandle implements FileHandleLike {
  readonly #file: MemFile;
  readonly #name: string;
  readonly #log: string[];

  constructor(file: MemFile, name: string, log: string[]) {
    this.#file = file;
    this.#name = name;
    this.#log = log;
  }

  getFile(): Promise<FileLike> {
    return Promise.resolve(new Blob([this.#file.data.slice()]));
  }

  createWritable(
    options?: { keepExistingData?: boolean },
  ): Promise<WritableLike> {
    return Promise.resolve(
      new MemWritable(
        this.#file,
        this.#name,
        options?.keepExistingData === true,
        this.#log,
      ),
    );
  }
}

class MemDir implements DirectoryLike {
  readonly entries = new Map<string, MemDir | MemFile>();
  readonly #log: string[];

  constructor(log: string[]) {
    this.#log = log;
  }

  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<DirectoryLike> {
    const found = this.entries.get(name);
    if (found instanceof MemDir) return Promise.resolve(found);
    if (found !== undefined || options?.create !== true) {
      return Promise.reject(new NotFound(name));
    }
    const made = new MemDir(this.#log);
    this.entries.set(name, made);
    return Promise.resolve(made);
  }

  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileHandleLike> {
    let found = this.entries.get(name);
    if (found instanceof MemDir) return Promise.reject(new NotFound(name));
    if (found === undefined) {
      if (options?.create !== true) return Promise.reject(new NotFound(name));
      found = new MemFile();
      this.entries.set(name, found);
    }
    return Promise.resolve(new MemHandle(found, name, this.#log));
  }

  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const found = this.entries.get(name);
    if (found === undefined) return Promise.reject(new NotFound(name));
    if (
      found instanceof MemDir && found.entries.size > 0 && !options?.recursive
    ) {
      return Promise.reject(new Error("not empty"));
    }
    this.entries.delete(name);
    return Promise.resolve();
  }

  async *keys(): AsyncIterable<string> {
    for (const name of [...this.entries.keys()]) yield name;
  }
}

export class FakeStorage implements StorageLike {
  readonly root: MemDir;
  /** `<file> seek <n>` and `<file> write <n>` in order, to check the Safari-safe sequence. */
  readonly writes: string[] = [];
  quota = 1_000_000;
  persisted = 0;

  constructor() {
    this.root = new MemDir(this.writes);
  }

  getDirectory(): Promise<DirectoryLike> {
    return Promise.resolve(this.root);
  }

  async estimate(): Promise<{ usage: number; quota: number }> {
    return { usage: await this.#usage(this.root), quota: this.quota };
  }

  async #usage(dir: MemDir): Promise<number> {
    let total = 0;
    for (const entry of dir.entries.values()) {
      total += entry instanceof MemDir
        ? await this.#usage(entry)
        : entry.data.length;
    }
    return total;
  }

  persist(): Promise<boolean> {
    this.persisted++;
    return Promise.resolve(true);
  }

  /** The names under `packs/<directory>/`. */
  async names(directory: "files" | "versions"): Promise<string[]> {
    try {
      const packs = await this.root.getDirectoryHandle("packs");
      const dir = await packs.getDirectoryHandle(directory);
      const names: string[] = [];
      for await (const name of dir.keys()) names.push(name);
      return names.sort();
    } catch {
      return [];
    }
  }
}
