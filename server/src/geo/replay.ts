// The geo replay log (05 §2.5.3, §2.5.4): every computed answer and curse
// condition check, with its inputs, result and the map version, so it can be
// recomputed later and compared. Server only. Nothing here reaches a viewer
// stream, and the structured log never carries these values (no coordinates).
import type { DatabaseSync } from "node:sqlite";
import { cardDef } from "@jetlag/rules";
import {
  type AnswerInput,
  type AnswerResult,
  computeAnswer,
  type ConditionResult,
  type CurseContext,
  evaluateCurseConditions,
  type TrailSample,
} from "@jetlag/geo";
import { canonicalJson } from "@jetlag/geo/format";
import { instantFromDb, instantToDb } from "../db/time.ts";
import type { GeoMap } from "./maps.ts";

/** Bump when the adapter or the engine changes what a stored input means. */
export const GEO_ENGINE_VERSION = "1.0.0";

export type ReplayKind = "answer" | "conditions";

export interface ReplayEntry {
  gameId: string;
  kind: ReplayKind;
  /** The question id or the card id. */
  subject: string;
  /** The instant the computation was judged at. */
  at: Temporal.Instant;
  mapVersionId: string;
  geoAlgoVersion: string;
  engineVersion: string;
  /** JSON-safe: Temporal values serialise to strings. */
  inputs: unknown;
  outputs: unknown;
}

export interface ReplayRecord {
  id: number;
  gameId: string;
  kind: ReplayKind;
  subject: string;
  at: Temporal.Instant;
  mapVersionId: string;
  geoAlgoVersion: string;
  engineVersion: string;
  /** As stored: parsed JSON, instants are strings. */
  inputs: unknown;
  outputs: unknown;
}

export interface ReplayLog {
  append(entry: ReplayEntry): number;
  /** A game's entries in the order they were computed. */
  list(gameId: string): ReplayRecord[];
}

export class MemoryReplayLog implements ReplayLog {
  readonly #rows: ReplayRecord[] = [];

  append(entry: ReplayEntry): number {
    const id = this.#rows.length + 1;
    this.#rows.push({
      ...entry,
      id,
      inputs: JSON.parse(JSON.stringify(entry.inputs)),
      outputs: JSON.parse(JSON.stringify(entry.outputs)),
    });
    return id;
  }

  list(gameId: string): ReplayRecord[] {
    return this.#rows.filter((r) => r.gameId === gameId);
  }
}

/** The log in `main.db` (`geo_computations`, append-only). */
export class SqliteReplayLog implements ReplayLog {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  append(entry: ReplayEntry): number {
    const result = this.#db.prepare(
      `INSERT INTO geo_computations
         (game_id, kind, subject, at, map_version_id, geo_algo_version,
          geo_engine_version, inputs_json, outputs_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      entry.gameId,
      entry.kind,
      entry.subject,
      instantToDb(entry.at),
      entry.mapVersionId,
      entry.geoAlgoVersion,
      entry.engineVersion,
      JSON.stringify(entry.inputs),
      JSON.stringify(entry.outputs),
    );
    return Number(result.lastInsertRowid);
  }

  list(gameId: string): ReplayRecord[] {
    const rows = this.#db.prepare(
      `SELECT id, game_id, kind, subject, at, map_version_id, geo_algo_version,
              geo_engine_version, inputs_json, outputs_json
         FROM geo_computations WHERE game_id = ? ORDER BY id`,
    ).all(gameId) as Record<string, string | number>[];
    return rows.map((r) => ({
      id: Number(r.id),
      gameId: String(r.game_id),
      kind: r.kind as ReplayKind,
      subject: String(r.subject),
      at: instantFromDb(String(r.at)),
      mapVersionId: String(r.map_version_id),
      geoAlgoVersion: String(r.geo_algo_version),
      engineVersion: String(r.geo_engine_version),
      inputs: JSON.parse(String(r.inputs_json)),
      outputs: JSON.parse(String(r.outputs_json)),
    }));
  }
}

// ---------------------------------------------------------------------------
// Recompute

const instant = (v: unknown): Temporal.Instant =>
  Temporal.Instant.from(v as string);

const reviveFix = <T extends { fixAt: unknown }>(
  fix: T | null | undefined,
) => (fix == null ? fix : { ...fix, fixAt: instant(fix.fixAt) });

/** A stored answer input back into the engine's input. */
export function reviveAnswerInput(stored: unknown): AnswerInput {
  const input = stored as Record<string, unknown>;
  return {
    ...input,
    now: instant(input.now),
    hider: reviveFix(input.hider as { fixAt: unknown } | null),
  } as unknown as AnswerInput;
}

/** A stored condition input back into the engine's context. */
export function reviveCurseContext(stored: unknown): CurseContext {
  const ctx = stored as Record<string, unknown>;
  const seekers = (ctx.seekers as { id: string; samples: TrailSample[] }[])
    .map((s) => ({
      ...s,
      samples: s.samples.map((x) => ({ ...x, fixAt: instant(x.fixAt) })),
    }));
  return {
    ...ctx,
    now: instant(ctx.now),
    hider: reviveFix(ctx.hider as { fixAt: unknown } | null),
    seekers,
  } as unknown as CurseContext;
}

/** What a stored computation gives today on `map`. */
export function recompute(record: ReplayRecord, map: GeoMap): unknown {
  if (record.kind === "answer") {
    const result: AnswerResult = computeAnswer(
      map.map,
      reviveAnswerInput(record.inputs),
    );
    return result;
  }
  const { cardId, ctx } = record.inputs as { cardId: string; ctx: unknown };
  const card = cardDef(cardId as Parameters<typeof cardDef>[0]);
  if (card === undefined) throw new RangeError(`unknown card ${cardId}`);
  const results: ConditionResult[] = evaluateCurseConditions(
    map.map,
    card,
    reviveCurseContext(ctx),
  );
  return results;
}

const normal = (value: unknown): string =>
  canonicalJson(JSON.parse(JSON.stringify(value)));

export interface ReplayCheck {
  record: ReplayRecord;
  same: boolean;
  /** The recomputed value, as JSON. */
  recomputed: unknown;
}

/** Recomputes a stored entry on its map version and compares it with the stored result. */
export function checkRecord(record: ReplayRecord, map: GeoMap): ReplayCheck {
  const recomputed = JSON.parse(JSON.stringify(recompute(record, map)));
  return {
    record,
    same: normal(recomputed) === normal(record.outputs),
    recomputed,
  };
}
