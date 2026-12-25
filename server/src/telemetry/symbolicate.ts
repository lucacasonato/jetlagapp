// Resolves JS stacks through the source maps in the private `symbols` bucket
// (05 §9.4). Maps are uploaded by CI under `js/{bundleId}/{path}.map`, where
// `path` is the file's path inside the bundle (`assets/index-ab12cd34.js`).
// Native stacks are resolved offline with `tools/symbolicate`.
import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import type { ErrorReport, Frame, ResolvedFrame } from "@jetlag/api";
import type { BlobStore } from "../drivers/blob.ts";
import type { SymbolicationState } from "./store.ts";

export interface Symbolicated {
  stack: ResolvedFrame[] | null;
  state: SymbolicationState;
}

export interface Symbolicator {
  resolve(report: ErrorReport): Promise<Symbolicated>;
}

type JsFrame = Extract<Frame, { file: string }>;

const isJsFrame = (frame: Frame): frame is JsFrame => "file" in frame;

const SAFE_SEGMENT = /^[A-Za-z0-9._@~+-]+$/;

/** Where the maps for a bundle live in the bucket. */
export function mapKey(bundleId: string, path: string): string {
  return `js/${bundleId}/${path}.map`;
}

/**
 * The paths a frame's file may have inside the bundle, longest first. The app
 * can be served under a base path, so leading segments are dropped one by one.
 */
export function candidatePaths(file: string): string[] {
  let pathname = file;
  try {
    pathname = new URL(file).pathname;
  } catch {
    // Not a URL: treat it as a path.
  }
  const segments = pathname.split("/").filter((s) => s !== "");
  if (segments.some((s) => !SAFE_SEGMENT.test(s) || s === "." || s === "..")) {
    return [];
  }
  return segments.map((_, i) => segments.slice(i).join("/"));
}

/** `../../src/lib/x.ts` reads better as `src/lib/x.ts`. */
function tidySource(source: string): string {
  return source.replace(/^(?:\.\.?\/)+/, "").replace(
    /^webpack:\/\/[^/]*\//,
    "",
  );
}

export class JsSymbolicator implements Symbolicator {
  readonly #symbols: BlobStore;
  readonly #maxCached: number;
  /** `null` remembers a missing map for a while. */
  readonly #cache = new Map<string, TraceMap | null>();

  constructor(symbols: BlobStore, options: { maxCachedMaps?: number } = {}) {
    this.#symbols = symbols;
    this.#maxCached = options.maxCachedMaps ?? 8;
  }

  async #load(key: string): Promise<TraceMap | null> {
    if (this.#cache.has(key)) {
      const hit = this.#cache.get(key) ?? null;
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return hit;
    }
    let map: TraceMap | null = null;
    try {
      const blob = await this.#symbols.get(key);
      if (blob !== null) {
        map = new TraceMap(new TextDecoder().decode(blob.bytes));
      }
    } catch {
      map = null;
    }
    // Missing maps are not cached: the upload may still be in flight.
    if (map !== null) {
      this.#cache.set(key, map);
      while (this.#cache.size > this.#maxCached) {
        const oldest = this.#cache.keys().next().value;
        if (oldest === undefined) break;
        this.#cache.delete(oldest);
      }
    }
    return map;
  }

  async #mapFor(bundleId: string, file: string): Promise<TraceMap | null> {
    for (const path of candidatePaths(file)) {
      const map = await this.#load(mapKey(bundleId, path));
      if (map !== null) return map;
    }
    return null;
  }

  async resolve(report: ErrorReport): Promise<Symbolicated> {
    // Android JVM frames also have a file and a line, but their names are
    // R8's: they need the mapping file, which `tools/symbolicate` applies.
    if (
      report.platform !== "web" ||
      report.frames.some((f) => !isJsFrame(f)) || report.frames.length === 0
    ) {
      return { stack: null, state: "unsupported" };
    }
    const bundleId = report.release.bundleId;
    const stack: ResolvedFrame[] = [];
    let mapped = 0;
    let mapsFound = 0;
    for (const frame of report.frames) {
      if (!isJsFrame(frame)) continue;
      const generated = `${frame.file}:${frame.line}:${frame.col}`;
      const map = await this.#mapFor(bundleId, frame.file);
      if (map === null) {
        stack.push({
          file: frame.file,
          line: frame.line,
          col: frame.col,
          fn: frame.fn ?? null,
          generated,
        });
        continue;
      }
      mapsFound++;
      // Browser stacks count columns from 1, source maps from 0.
      const original = originalPositionFor(map, {
        line: frame.line,
        column: Math.max(0, frame.col - 1),
      });
      if (original.source === null) {
        stack.push({
          file: frame.file,
          line: frame.line,
          col: frame.col,
          fn: frame.fn ?? null,
          generated,
        });
        continue;
      }
      mapped++;
      stack.push({
        file: tidySource(original.source),
        line: original.line,
        col: original.column === null ? null : original.column + 1,
        fn: original.name ?? frame.fn ?? null,
        generated,
      });
    }
    if (mapsFound === 0) return { stack, state: "missing_maps" };
    return {
      stack,
      state: mapped === stack.length ? "resolved" : "partial",
    };
  }
}
