// Patches of the draft document (02 §1.12). A patch is a list of `add`,
// `replace` and `remove` operations on JSON Pointers (RFC 6901, RFC 6902
// without `move`, `copy` and `test`). Applying a patch also gives the inverse
// patch, which is what undo stores.
import type { PatchOp } from "@jetlag/api";

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

export class PatchError extends Error {
  constructor(
    readonly pointer: string,
    readonly reason:
      | "path"
      | "missing"
      | "index"
      | "type"
      | "root"
      | "forbidden_key",
  ) {
    super(`patch ${reason} at ${pointer}`);
    this.name = "PatchError";
  }
}

/** Names that would reach the prototype chain. */
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

const INDEX = /^(0|[1-9][0-9]*)$/;

function segmentsOf(path: string): string[] {
  if (path === "") throw new PatchError(path, "root");
  if (!path.startsWith("/")) throw new PatchError(path, "path");
  return path.slice(1).split("/").map((s) => {
    if (/~(?![01])/.test(s)) throw new PatchError(path, "path");
    const key = s.replaceAll("~1", "/").replaceAll("~0", "~");
    if (FORBIDDEN.has(key)) throw new PatchError(path, "forbidden_key");
    return key;
  });
}

export function pointerOf(segments: readonly string[]): string {
  return segments.map((s) =>
    "/" + s.replaceAll("~", "~0").replaceAll("/", "~1")
  ).join("");
}

type Container = Json[] | { [key: string]: Json };

function isContainer(value: Json | undefined): value is Container {
  return typeof value === "object" && value !== null;
}

/** The container that holds the last segment. */
function parentOf(doc: Json, segments: readonly string[], path: string) {
  let node: Json | undefined = doc;
  for (const key of segments.slice(0, -1)) {
    if (!isContainer(node)) throw new PatchError(path, "missing");
    if (Array.isArray(node)) {
      if (!INDEX.test(key)) throw new PatchError(path, "index");
      node = node[Number(key)];
    } else {
      node = Object.hasOwn(node, key) ? node[key] : undefined;
    }
    if (node === undefined) throw new PatchError(path, "missing");
  }
  if (!isContainer(node)) throw new PatchError(path, "type");
  return node;
}

function copy<T extends Json>(value: T): T {
  return structuredClone(value);
}

/**
 * Applies `ops` to a copy of `doc`. `inverse` undoes the patch when applied to
 * the result. Throws `PatchError` for a path that does not fit the document.
 */
export function applyPatch(
  doc: Json,
  ops: readonly PatchOp[],
): { doc: Json; inverse: PatchOp[] } {
  const root = copy(doc);
  const inverse: PatchOp[] = [];
  for (const op of ops) {
    const segments = segmentsOf(op.path);
    const last = segments[segments.length - 1]!;
    const parent = parentOf(root, segments, op.path);
    if (Array.isArray(parent)) {
      if (op.op === "add") {
        const at = last === "-" ? parent.length : indexOf(last, op.path);
        if (at > parent.length) throw new PatchError(op.path, "index");
        parent.splice(at, 0, copy(op.value as Json));
        inverse.push({
          op: "remove",
          path: pointerOf([...segments.slice(0, -1), String(at)]),
        });
      } else {
        const at = indexOf(last, op.path);
        if (at >= parent.length) throw new PatchError(op.path, "missing");
        const old = parent[at]!;
        if (op.op === "replace") {
          parent[at] = copy(op.value as Json);
          inverse.push({ op: "replace", path: op.path, value: old });
        } else {
          parent.splice(at, 1);
          inverse.push({ op: "add", path: op.path, value: old });
        }
      }
    } else {
      const has = Object.hasOwn(parent, last);
      if (op.op === "add") {
        const old = has ? parent[last]! : undefined;
        parent[last] = copy(op.value as Json);
        inverse.push(
          old === undefined
            ? { op: "remove", path: op.path }
            : { op: "replace", path: op.path, value: old },
        );
      } else {
        if (!has) throw new PatchError(op.path, "missing");
        const old = parent[last]!;
        if (op.op === "replace") {
          parent[last] = copy(op.value as Json);
          inverse.push({ op: "replace", path: op.path, value: old });
        } else {
          delete parent[last];
          inverse.push({ op: "add", path: op.path, value: old });
        }
      }
    }
  }
  return { doc: root, inverse: inverse.reverse() };
}

function indexOf(key: string, path: string): number {
  if (!INDEX.test(key)) throw new PatchError(path, "index");
  return Number(key);
}
