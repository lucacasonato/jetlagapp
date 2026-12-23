// Per-message review status (05 §15.2, §15.7). The hash is computed from the
// parsed data model, so whitespace-only edits keep a review. Any other change
// to a message makes it a draft again.

import { createHash } from "node:crypto";
import { parseMessage } from "messageformat";
import type { CatalogDir, ReviewEntry, ReviewFile } from "./catalog.ts";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** sha256 of the normalized data model. Unparseable text hashes as raw text. */
export function messageHash(source: string): string {
  let data: string;
  try {
    data = "model:" + JSON.stringify(canonical(parseMessage(source)));
  } catch {
    data = "raw:" + source;
  }
  return createHash("sha256").update(data).digest("hex");
}

export type DraftReason = "no-entry" | "not-approved" | "changed";

export type Status =
  | { readonly status: "reviewed"; readonly entry: ReviewEntry }
  | { readonly status: "draft"; readonly reason: DraftReason };

/** The effective status of one message. */
export function statusOf(
  source: string,
  entry: ReviewEntry | undefined,
): Status {
  if (entry === undefined) return { status: "draft", reason: "no-entry" };
  if (entry.status !== "reviewed") {
    return { status: "draft", reason: "not-approved" };
  }
  if (entry.hash !== messageHash(source)) {
    return { status: "draft", reason: "changed" };
  }
  return { status: "reviewed", entry };
}

export const REASON_TEXT: Readonly<Record<DraftReason, string>> = {
  "no-entry": "never reviewed",
  "not-approved": "not approved",
  "changed": "changed since review",
};

/** Marks `keys` as reviewed. Throws for a key that is not a string message. */
export function approve(
  catalog: CatalogDir,
  keys: readonly string[],
  reviewer: string,
  at: string,
): ReviewFile {
  const next: Record<string, ReviewEntry> = { ...catalog.review };
  for (const key of keys) {
    const entry = catalog.entries.find((e) => e.key === key);
    if (!entry || typeof entry.source !== "string") {
      throw new Error(`no message with key ${key}`);
    }
    next[key] = {
      hash: messageHash(entry.source),
      status: "reviewed",
      reviewer,
      at,
      context: catalog.review[key]?.context,
    };
  }
  return next;
}

/** Drops review entries whose key no longer exists. */
export function prune(catalog: CatalogDir): ReviewFile {
  const live = new Set(catalog.entries.map((e) => e.key));
  return Object.fromEntries(
    Object.entries(catalog.review).filter(([key]) => live.has(key)),
  );
}
