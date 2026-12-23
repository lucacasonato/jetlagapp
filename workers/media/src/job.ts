// One `media.process` job (05 §3.4 step 7): fetch the raw upload, check it is
// the file the client committed to, process it, store the results and delete
// the upload. It only knows bucket keys and the request: no database.
import { MAX_THUMB_BYTES, type MediaKind } from "@jetlag/api";
import { CONTAINER_KINDS, sniff } from "./sniff.ts";
import type { ObjectStorage } from "../../../server/src/drivers/s3.ts";
import {
  derivedKey,
  originalKey,
  thumbKey,
} from "../../../server/src/media/keys.ts";
import {
  type ParsedProcessRequest,
  type ProcessResult,
  type RejectReason,
  zProcessResult,
} from "../../../server/src/media/protocol.ts";
import { createHash } from "node:crypto";
import { processMedia, processPreview, Rejection } from "./process.ts";
import type { MediaTools } from "./tools.ts";

export interface JobDeps {
  storage: ObjectStorage;
  tools: MediaTools;
  /** Directory for scratch files. Each job makes and removes its own. */
  workDir: string;
}

/** Runs the step the request asks for. */
export function runStep(
  request: ParsedProcessRequest,
  deps: JobDeps,
): Promise<ProcessResult> {
  return request.step === "preview"
    ? runPreview(request, deps)
    : runJob(request, deps);
}

/**
 * The first, fast step: only the client's thumb, re-encoded at 320 px without
 * metadata and stored as `preview.jpg`. The client's own thumb may carry GPS,
 * so nobody but its owner is shown it. This is what others see until the full
 * files are ready. The thumb itself stays for the full step to delete.
 */
async function runPreview(
  request: ParsedProcessRequest,
  deps: JobDeps,
): Promise<ProcessResult> {
  const { storage } = deps;
  const id = request.mediaId;
  if (request.thumbSha256 === null) return rejected("missing");
  const thumb = await storage.get(thumbKey(id));
  if (thumb === null) return rejected("missing");
  if (thumb.size > MAX_THUMB_BYTES) {
    await thumb.body.cancel();
    return rejected("too_large");
  }

  await Deno.mkdir(deps.workDir, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: deps.workDir, prefix: "preview-" });
  try {
    const source = `${dir}/thumb`;
    const reason = await download(thumb.body, source, {
      bytes: thumb.size,
      sha256: request.thumbSha256,
    });
    if (reason !== undefined) return rejected(reason);
    if (!await isKind(source, "image")) return rejected("type_mismatch");
    let preview;
    try {
      preview = await processPreview(deps.tools, source, dir);
    } catch (error) {
      if (error instanceof Rejection) return rejected(error.reason);
      throw error;
    }
    const key = derivedKey(id, "preview.jpg");
    await storage.put(key, preview.bytes, { contentType: preview.contentType });
    return { outcome: "preview", derived: { preview: key } };
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

/**
 * Processes one file. Resolves to a result, `ready` or `rejected`, that is
 * final. Throws for anything that may go away: the bucket or a tool being
 * down, or an output that is not clean.
 */
export async function runJob(
  request: ParsedProcessRequest,
  deps: JobDeps,
): Promise<ProcessResult> {
  const { storage } = deps;
  const id = request.mediaId;

  const original = await storage.get(originalKey(id));
  if (original === null) {
    // A retry after a job that finished but whose answer was lost.
    const done = await storedResult(storage, id);
    return done ?? { outcome: "rejected", reason: "missing" };
  }

  await Deno.mkdir(deps.workDir, { recursive: true });
  const dir = await Deno.makeTempDir({ dir: deps.workDir, prefix: "job-" });
  try {
    const source = `${dir}/source`;
    const reason = await download(original.body, source, request);
    const result = reason !== undefined
      ? rejected(reason)
      : await process(request, deps, source, dir);
    if (result.outcome === "rejected") {
      await storage.delete(originalKey(id));
      await storage.delete(thumbKey(id));
      return result;
    }
    // The answer is stored before the upload goes, so that a retry after a
    // crash in between still finds it.
    await storage.put(
      derivedKey(id, "result.json"),
      new TextEncoder().encode(JSON.stringify(result)),
      { contentType: "application/json" },
    );
    await storage.delete(originalKey(id));
    await storage.delete(thumbKey(id));
    return result;
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

const rejected = (reason: RejectReason): ProcessResult => ({
  outcome: "rejected",
  reason,
});

async function storedResult(
  storage: ObjectStorage,
  id: string,
): Promise<ProcessResult | null> {
  const stored = await storage.get(derivedKey(id, "result.json"));
  if (stored === null) return null;
  const parsed = zProcessResult.safeParse(
    JSON.parse(await new Response(stored.body).text()),
  );
  return parsed.success ? parsed.data : null;
}

/**
 * Writes the upload to `path` and hashes it on the way. The client could have
 * replaced the object after `complete` (the presigned URL still works), so the
 * hash is checked again here against what the client committed to.
 */
async function download(
  body: ReadableStream<Uint8Array>,
  path: string,
  request: { bytes: number; sha256: string },
): Promise<RejectReason | undefined> {
  const hash = createHash("sha256");
  let size = 0;
  const file = await Deno.open(path, { write: true, create: true });
  try {
    for await (const chunk of body) {
      size += chunk.byteLength;
      // Stop at the committed size, so a swapped-in huge file can't fill the disk.
      if (size > request.bytes) return "size_mismatch";
      hash.update(chunk);
      await file.write(chunk);
    }
  } finally {
    file.close();
  }
  if (size !== request.bytes) return "size_mismatch";
  if (hash.digest("hex") !== request.sha256) return "hash_mismatch";
  return undefined;
}

async function process(
  request: ParsedProcessRequest,
  deps: JobDeps,
  source: string,
  dir: string,
): Promise<ProcessResult> {
  if (!await isKind(source, request.kind)) return rejected("type_mismatch");

  let processed;
  try {
    processed = await processMedia(deps.tools, request.kind, source, dir);
  } catch (error) {
    if (error instanceof Rejection) return rejected(error.reason);
    throw error;
  }

  const id = request.mediaId;
  for (const output of processed.files) {
    await deps.storage.put(derivedKey(id, output.file), output.bytes, {
      contentType: output.contentType,
    });
  }
  const main = processed.files.find((f) => f.file === processed.names.main)!;
  return {
    outcome: "ready",
    mime: processed.mime,
    bytes: main.bytes.byteLength,
    width: processed.width,
    height: processed.height,
    duration: processed.duration?.toString() ?? null,
    derived: Object.fromEntries(
      Object.entries(processed.names).map(([name, file]) => [
        name,
        derivedKey(id, file),
      ]),
    ),
  };
}

/** Does the start of the file look like a file of this kind? */
async function isKind(path: string, kind: MediaKind): Promise<boolean> {
  const head = new Uint8Array(32);
  const file = await Deno.open(path);
  let read: number | null;
  try {
    read = await file.read(head);
  } finally {
    file.close();
  }
  const container = sniff(head.subarray(0, read ?? 0));
  return container !== undefined && CONTAINER_KINDS[container].includes(kind);
}
