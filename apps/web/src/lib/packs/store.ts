// Offline map packs in OPFS (05 §4.6.6). The page writes them, the service
// worker serves them (`serve.ts`). Both read the layout from here.
//
//   packs/files/<name>          the bytes of one file. Names are content
//                               addressed (`<sha256>.<ext>`), so a version that
//                               shares a file with another one shares the bytes.
//   packs/files/<name>.state    `{ chunks, done }`: how many chunks of the file
//                               are verified, and whether the file is whole.
//   packs/versions/<id>.json    `{ mapVersionId, files, bytes }`: written last.
//                               A version is complete when this exists.
//
// No file is renamed when it is done: Safari's `move()` takes other arguments
// (SPK-S2). The state file says when a file is whole instead.

/** The OPFS handles the code uses. The real ones fit these. */
export interface FileLike extends Blob {
  readonly size: number;
}

export interface WritableLike {
  seek(position: number): Promise<void>;
  write(data: BufferSource | Blob): Promise<void>;
  close(): Promise<void>;
}

export interface FileHandleLike {
  getFile(): Promise<FileLike>;
  createWritable(
    options?: { keepExistingData?: boolean },
  ): Promise<WritableLike>;
}

export interface DirectoryLike {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<DirectoryLike>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  keys(): AsyncIterable<string>;
}

export interface StorageLike {
  getDirectory(): Promise<DirectoryLike>;
  estimate(): Promise<{ usage?: number; quota?: number }>;
  persist?(): Promise<boolean>;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** A pack file name or map version id is one safe path segment. */
export const isFileName = (value: string): boolean =>
  NAME.test(value) && !value.includes("..");
export const isVersionId = (value: string): boolean => ID.test(value);

/** The file name of a manifest `path`: the last segment. */
export const fileNameOf = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

export interface VersionMarker {
  mapVersionId: string;
  /** The names of the files of this version. */
  files: string[];
  bytes: number;
}

export interface FileState {
  /** Chunks verified from the start of the file. */
  chunks: number;
  done: boolean;
}

async function dir(
  storage: StorageLike,
  name: "files" | "versions",
  create: boolean,
): Promise<DirectoryLike> {
  const root = await storage.getDirectory();
  const packs = await root.getDirectoryHandle("packs", { create });
  return packs.getDirectoryHandle(name, { create });
}

async function readJson(
  directory: DirectoryLike,
  name: string,
): Promise<unknown> {
  try {
    const file = await (await directory.getFileHandle(name)).getFile();
    return JSON.parse(await file.text());
  } catch {
    return undefined;
  }
}

async function writeJson(
  directory: DirectoryLike,
  name: string,
  value: unknown,
): Promise<void> {
  const writable = await (await directory.getFileHandle(name, { create: true }))
    .createWritable();
  await writable.write(new Blob([JSON.stringify(value)]));
  await writable.close();
}

function isMarker(value: unknown): value is VersionMarker {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<VersionMarker>;
  return typeof v.mapVersionId === "string" && typeof v.bytes === "number" &&
    Array.isArray(v.files) && v.files.every((f) => typeof f === "string");
}

export async function readVersion(
  storage: StorageLike,
  mapVersionId: string,
): Promise<VersionMarker | undefined> {
  if (!isVersionId(mapVersionId)) return undefined;
  try {
    const marker = await readJson(
      await dir(storage, "versions", false),
      `${mapVersionId}.json`,
    );
    return isMarker(marker) && marker.mapVersionId === mapVersionId
      ? marker
      : undefined;
  } catch {
    return undefined;
  }
}

export async function writeVersion(
  storage: StorageLike,
  marker: VersionMarker,
): Promise<void> {
  await writeJson(
    await dir(storage, "versions", true),
    `${marker.mapVersionId}.json`,
    marker,
  );
}

/**
 * A file of a complete version, or `undefined`. A name the marker does not
 * list is not served, even if its bytes are on disk for another version.
 */
export async function openFile(
  storage: StorageLike,
  mapVersionId: string,
  name: string,
): Promise<FileLike | undefined> {
  if (!isFileName(name)) return undefined;
  const marker = await readVersion(storage, mapVersionId);
  if (marker === undefined || !marker.files.includes(name)) return undefined;
  try {
    const files = await dir(storage, "files", false);
    return await (await files.getFileHandle(name)).getFile();
  } catch {
    return undefined;
  }
}

export async function readState(
  storage: StorageLike,
  name: string,
): Promise<FileState> {
  try {
    const value = await readJson(
      await dir(storage, "files", false),
      `${name}.state`,
    ) as Partial<FileState> | undefined;
    if (value !== undefined && Number.isInteger(value.chunks)) {
      return { chunks: value.chunks!, done: value.done === true };
    }
  } catch {
    // Nothing stored yet.
  }
  return { chunks: 0, done: false };
}

export async function writeState(
  storage: StorageLike,
  name: string,
  state: FileState,
): Promise<void> {
  await writeJson(await dir(storage, "files", true), `${name}.state`, state);
}

/** The file's handle, created when missing. The downloader writes chunks to it. */
export async function fileHandle(
  storage: StorageLike,
  name: string,
): Promise<FileHandleLike> {
  return (await dir(storage, "files", true)).getFileHandle(name, {
    create: true,
  });
}

/** The size of a stored file, or -1 when there is none. Creates nothing. */
export async function fileSize(
  storage: StorageLike,
  name: string,
): Promise<number> {
  try {
    const files = await dir(storage, "files", false);
    return (await (await files.getFileHandle(name)).getFile()).size;
  } catch {
    return -1;
  }
}

export async function deleteFile(
  storage: StorageLike,
  name: string,
): Promise<void> {
  const files = await dir(storage, "files", true);
  for (const entry of [name, `${name}.state`]) {
    await files.removeEntry(entry).catch(() => {});
  }
}

async function allVersions(storage: StorageLike): Promise<VersionMarker[]> {
  const versions: VersionMarker[] = [];
  try {
    const directory = await dir(storage, "versions", false);
    for await (const entry of directory.keys()) {
      const id = entry.replace(/\.json$/, "");
      const marker = await readVersion(storage, id);
      if (marker !== undefined) versions.push(marker);
    }
  } catch {
    // No versions directory: nothing is stored.
  }
  return versions;
}

/**
 * Deletes the marker of a version, then the files no other version lists.
 * `keep` are files a running download is writing.
 */
export async function removeVersion(
  storage: StorageLike,
  mapVersionId: string,
  keep: ReadonlySet<string> = new Set(),
): Promise<void> {
  if (isVersionId(mapVersionId)) {
    try {
      await (await dir(storage, "versions", false)).removeEntry(
        `${mapVersionId}.json`,
      );
    } catch {
      // Not complete: only partial files to clean.
    }
  }
  await collectGarbage(storage, keep);
}

export async function collectGarbage(
  storage: StorageLike,
  keep: ReadonlySet<string> = new Set(),
): Promise<void> {
  const used = new Set(keep);
  for (const marker of await allVersions(storage)) {
    for (const name of marker.files) used.add(name);
  }
  let files: DirectoryLike;
  try {
    files = await dir(storage, "files", false);
  } catch {
    return;
  }
  const names = new Set<string>();
  for await (const entry of files.keys()) {
    names.add(entry.replace(/\.state$/, ""));
  }
  for (const name of names) {
    if (!used.has(name)) await deleteFile(storage, name);
  }
}
