// Drafts (02 §1.12): one per map, changed by patches that are kept in a
// persisted op log. Undo and redo walk that log, so they work after a reload
// and on another device. A soft lock keeps a single editing session.
import type { DatabaseSync } from "node:sqlite";
import type { PatchOp } from "@jetlag/api";
import { canonicalJson } from "@jetlag/geo/format";
import type { Clock } from "@jetlag/time";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import { normalizeDraft } from "./draft-doc.ts";
import { MapError } from "./errors.ts";
import { applyPatch, type Json, PatchError } from "./patch.ts";

/** Ops kept per draft for undo (02 §1.12). */
export const MAX_UNDO_OPS = 500;

/** A lock that nobody renewed for this long is free. */
export const LOCK_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 2,
});

export interface Editor {
  userId: string;
  sessionId: string;
}

export interface DraftLock {
  heldBySelf: boolean;
  expiresAt: Temporal.Instant;
}

export interface DraftView {
  mapId: string;
  revision: number;
  updatedAt: Temporal.Instant;
  document: { [key: string]: Json };
  canUndo: boolean;
  canRedo: boolean;
  lock: DraftLock | null;
}

export interface EditResult {
  revision: number;
  updatedAt: Temporal.Instant;
  applied: PatchOp[];
  canUndo: boolean;
  canRedo: boolean;
  lock: DraftLock;
}

interface DraftRow {
  map_id: string;
  revision: number;
  document_json: string;
  updated_at: string;
  lock_session_id: string | null;
  lock_user_id: string | null;
  lock_expires_at: string | null;
}

interface OpRow {
  seq: number;
  forward_json: string;
  inverse_json: string;
}

const same = (a: Json, b: Json): boolean =>
  canonicalJson(a) === canonicalJson(b);

function patchProblem(error: PatchError): MapError {
  return new MapError("map.patch_invalid", {}, [{
    pointer: error.pointer,
    code: "validation.invalid_value",
    params: { reason: error.reason },
  }]);
}

export class DraftStore {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;

  constructor(options: { db: DatabaseSync; clock: Clock }) {
    this.#db = options.db;
    this.#clock = options.clock;
  }

  /** Creates the draft of a new map. Run inside the transaction that creates the map. */
  create(mapId: string, document: Json): void {
    const normalized = normalizeDraft(document);
    if (!normalized.ok) {
      throw new MapError("map.draft_invalid", {}, normalized.errors);
    }
    this.#db.prepare(
      `INSERT INTO map_drafts (map_id, revision, document_json, updated_at)
       VALUES (?, 0, ?, ?)`,
    ).run(
      mapId,
      JSON.stringify(normalized.doc),
      instantToDb(this.#clock.now()),
    );
  }

  /** `null` when the map has no draft. `session` decides `lock.heldBySelf`. */
  get(mapId: string, session: string | null): DraftView | null {
    const row = this.#row(mapId);
    if (row === undefined) return null;
    const lock = this.#lockOf(row, session);
    return {
      mapId,
      revision: row.revision,
      updatedAt: instantFromDb(row.updated_at),
      document: JSON.parse(row.document_json),
      ...this.#history(mapId),
      lock,
    };
  }

  /** The document and revision, for a build. */
  document(mapId: string): { revision: number; document: Json } | null {
    const row = this.#row(mapId);
    return row === undefined
      ? null
      : { revision: row.revision, document: JSON.parse(row.document_json) };
  }

  edit(
    mapId: string,
    editor: Editor,
    baseRevision: number,
    patch: readonly PatchOp[],
    label?: string,
  ): EditResult {
    return transaction(this.#db, () => {
      const row = this.#need(mapId);
      const lock = this.#acquire(row, editor, false);
      if (row.revision !== baseRevision) {
        throw new MapError("map.draft_conflict", { revision: row.revision });
      }
      const before = JSON.parse(row.document_json) as Json;
      let patched;
      try {
        patched = applyPatch(before, patch);
      } catch (error) {
        if (error instanceof PatchError) throw patchProblem(error);
        throw error;
      }
      const after = normalizeDraft(patched.doc);
      if (!after.ok) throw new MapError("map.draft_invalid", {}, after.errors);
      if (same(before, after.doc)) {
        // Nothing changed: the revision stays and no op is kept.
        return {
          revision: row.revision,
          updatedAt: instantFromDb(row.updated_at),
          applied: [...patch],
          ...this.#history(mapId),
          lock,
        };
      }
      const inverse = this.#inverse(before, after.doc, patched.inverse);
      // A new edit ends the redo stack.
      this.#db.prepare(
        "DELETE FROM map_draft_ops WHERE map_id = ? AND undone = 1",
      ).run(mapId);
      const last = this.#db.prepare(
        "SELECT COALESCE(MAX(seq), 0) AS seq FROM map_draft_ops WHERE map_id = ?",
      ).get(mapId) as { seq: number };
      const seq = last.seq + 1;
      const now = this.#clock.now();
      this.#db.prepare(
        `INSERT INTO map_draft_ops
           (map_id, seq, label, forward_json, inverse_json, actor_user_id, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        mapId,
        seq,
        label ?? null,
        JSON.stringify(patch),
        JSON.stringify(inverse),
        editor.userId,
        instantToDb(now),
      );
      this.#db.prepare(
        "DELETE FROM map_draft_ops WHERE map_id = ? AND seq <= ?",
      ).run(mapId, seq - MAX_UNDO_OPS);
      const revision = this.#store(mapId, row.revision + 1, after.doc, now);
      return {
        revision,
        updatedAt: now,
        applied: [...patch],
        ...this.#history(mapId),
        lock,
      };
    });
  }

  undo(mapId: string, editor: Editor, baseRevision: number): EditResult {
    return this.#step(mapId, editor, baseRevision, "undo");
  }

  redo(mapId: string, editor: Editor, baseRevision: number): EditResult {
    return this.#step(mapId, editor, baseRevision, "redo");
  }

  /** Takes or renews the lock. `takeOver` takes it from another session. */
  lock(mapId: string, editor: Editor, takeOver: boolean): DraftLock {
    return transaction(this.#db, () => {
      return this.#acquire(this.#need(mapId), editor, takeOver);
    });
  }

  /** Removes the draft and its history, when a map is deleted. */
  remove(mapId: string): void {
    this.#db.prepare("DELETE FROM map_draft_ops WHERE map_id = ?").run(mapId);
    this.#db.prepare("DELETE FROM map_drafts WHERE map_id = ?").run(mapId);
  }

  #step(
    mapId: string,
    editor: Editor,
    baseRevision: number,
    direction: "undo" | "redo",
  ): EditResult {
    return transaction(this.#db, () => {
      const row = this.#need(mapId);
      const lock = this.#acquire(row, editor, false);
      if (row.revision !== baseRevision) {
        throw new MapError("map.draft_conflict", { revision: row.revision });
      }
      const op = this.#db.prepare(
        direction === "undo"
          ? `SELECT seq, forward_json, inverse_json FROM map_draft_ops
             WHERE map_id = ? AND undone = 0 ORDER BY seq DESC LIMIT 1`
          : `SELECT seq, forward_json, inverse_json FROM map_draft_ops
             WHERE map_id = ? AND undone = 1 ORDER BY seq ASC LIMIT 1`,
      ).get(mapId) as OpRow | undefined;
      if (op === undefined) {
        throw new MapError(
          direction === "undo" ? "map.nothing_to_undo" : "map.nothing_to_redo",
        );
      }
      const patch = JSON.parse(
        direction === "undo" ? op.inverse_json : op.forward_json,
      ) as PatchOp[];
      let patched;
      try {
        patched = applyPatch(JSON.parse(row.document_json), patch);
      } catch (error) {
        if (error instanceof PatchError) throw patchProblem(error);
        throw error;
      }
      const after = normalizeDraft(patched.doc);
      if (!after.ok) throw new MapError("map.draft_invalid", {}, after.errors);
      this.#db.prepare(
        "UPDATE map_draft_ops SET undone = ? WHERE map_id = ? AND seq = ?",
      ).run(direction === "undo" ? 1 : 0, mapId, op.seq);
      const now = this.#clock.now();
      const revision = this.#store(mapId, row.revision + 1, after.doc, now);
      return {
        revision,
        updatedAt: now,
        applied: patch,
        ...this.#history(mapId),
        lock,
      };
    });
  }

  /**
   * The patch that restores `before`. The inverse of the request is used when
   * it does, because normalizing can change more than the request said (it
   * fills defaults and drops unknown keys). Otherwise whole top-level members
   * are put back.
   */
  #inverse(
    before: Json,
    after: { [key: string]: Json },
    candidate: PatchOp[],
  ): PatchOp[] {
    try {
      const restored = applyPatch(after, candidate).doc;
      const normalized = normalizeDraft(restored);
      if (normalized.ok && same(normalized.doc, before)) return candidate;
    } catch (error) {
      if (!(error instanceof PatchError)) throw error;
    }
    const old = before as { [key: string]: Json };
    const ops: PatchOp[] = [];
    for (const key of Object.keys(after)) {
      const path = "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
      if (!Object.hasOwn(old, key)) ops.push({ op: "remove", path });
      else if (!same(old[key]!, after[key]!)) {
        ops.push({ op: "replace", path, value: old[key]! });
      }
    }
    for (const key of Object.keys(old)) {
      if (Object.hasOwn(after, key)) continue;
      const path = "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
      ops.push({ op: "add", path, value: old[key]! });
    }
    return ops;
  }

  #store(
    mapId: string,
    revision: number,
    document: Json,
    now: Temporal.Instant,
  ): number {
    this.#db.prepare(
      `UPDATE map_drafts SET revision = ?, document_json = ?, updated_at = ?
       WHERE map_id = ?`,
    ).run(revision, JSON.stringify(document), instantToDb(now), mapId);
    return revision;
  }

  #history(mapId: string): { canUndo: boolean; canRedo: boolean } {
    const rows = this.#db.prepare(
      `SELECT undone, COUNT(*) AS n FROM map_draft_ops WHERE map_id = ?
       GROUP BY undone`,
    ).all(mapId) as unknown as { undone: number; n: number }[];
    const count = (undone: number) =>
      rows.find((r) => r.undone === undone)?.n ?? 0;
    return { canUndo: count(0) > 0, canRedo: count(1) > 0 };
  }

  #row(mapId: string): DraftRow | undefined {
    return this.#db.prepare("SELECT * FROM map_drafts WHERE map_id = ?").get(
      mapId,
    ) as DraftRow | undefined;
  }

  #need(mapId: string): DraftRow {
    const row = this.#row(mapId);
    if (row === undefined) throw new MapError("map.not_found");
    return row;
  }

  #lockOf(row: DraftRow, session: string | null): DraftLock | null {
    if (row.lock_session_id === null || row.lock_expires_at === null) {
      return null;
    }
    const expiresAt = instantFromDb(row.lock_expires_at);
    if (Temporal.Instant.compare(expiresAt, this.#clock.now()) <= 0) {
      return null;
    }
    return { heldBySelf: row.lock_session_id === session, expiresAt };
  }

  /** Gives the lock to the editor if it is free, expired or theirs. */
  #acquire(row: DraftRow, editor: Editor, takeOver: boolean): DraftLock {
    const held = this.#lockOf(row, editor.sessionId);
    if (held !== null && !held.heldBySelf && !takeOver) {
      throw new MapError("map.draft_locked", {
        until: held.expiresAt.toString(),
      });
    }
    const expiresAt = this.#clock.now().add(LOCK_TTL);
    this.#db.prepare(
      `UPDATE map_drafts SET lock_session_id = ?, lock_user_id = ?,
         lock_expires_at = ? WHERE map_id = ?`,
    ).run(editor.sessionId, editor.userId, instantToDb(expiresAt), row.map_id);
    return { heldBySelf: true, expiresAt };
  }
}
