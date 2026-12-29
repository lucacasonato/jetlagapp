// Reads of the per-viewer streams the actor writes (`game_stream_events`). The
// gateway and the HTTP catch-up both read through here, and only ever with a
// stream name the server derived from the caller's membership.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { StreamItem } from "@jetlag/api/realtime";
import { itemOfStored } from "./wire.ts";

interface Row {
  seq: number;
  source_seq: number;
  type: string;
  payload_json: string;
}

export class StreamStore {
  readonly #head: StatementSync;
  readonly #after: StatementSync;
  readonly #epoch: StatementSync;
  readonly #ofRun: StatementSync;
  readonly #public: StatementSync;
  readonly #lastFor: StatementSync;

  constructor(db: DatabaseSync) {
    this.#head = db.prepare(
      `SELECT COALESCE(MAX(seq), 0) AS seq FROM game_stream_events
       WHERE game_id = ? AND viewer_class = ?`,
    );
    this.#epoch = db.prepare(
      `SELECT COALESCE(MAX(seq), 0) AS seq FROM game_stream_events
       WHERE game_id = ? AND viewer_class = 'hider_team'
         AND type IN ('RunPlanningStarted', 'HiderTeamAssigned')`,
    );
    this.#lastFor = db.prepare(
      `SELECT MAX(seq) AS seq FROM game_stream_events
       WHERE game_id = ? AND viewer_class = ?
         AND source_seq BETWEEN ? AND ?`,
    );
    this.#ofRun = db.prepare(
      `SELECT seq, source_seq, type, payload_json FROM game_stream_events
       WHERE game_id = ? AND viewer_class = ?
         AND json_extract(payload_json, '$.runId') = ?
       ORDER BY seq`,
    );
    // What the whole game may read below the floor of the hider stream: the
    // events the spectator stream carries in full, the public ones.
    this.#public = db.prepare(
      `SELECT h.seq, h.source_seq, h.type, h.payload_json
       FROM game_stream_events h
       WHERE h.game_id = ? AND h.viewer_class = ? AND h.seq <= ?
         AND EXISTS (
           SELECT 1 FROM game_stream_events s
           WHERE s.game_id = h.game_id AND s.viewer_class = 'spectator'
             AND s.source_seq = h.source_seq
             AND json_extract(s.payload_json, '$.view') = 'full')
       ORDER BY h.seq`,
    );
    this.#after = db.prepare(
      `SELECT seq, source_seq, type, payload_json FROM game_stream_events
       WHERE game_id = ? AND viewer_class = ? AND seq > ?
       ORDER BY seq LIMIT ?`,
    );
  }

  /** The last sequence number of a stream, 0 if it is empty. */
  head(gameId: string, stream: string): number {
    return (this.#head.get(gameId, stream) as { seq: number }).seq;
  }

  /**
   * The last sequence number of `stream` that came from the events
   * `firstSource` to `lastSource` of the log, or `null` when none did.
   */
  lastFor(
    gameId: string,
    stream: string,
    firstSource: number,
    lastSource: number,
  ): number | null {
    const row = this.#lastFor.get(gameId, stream, firstSource, lastSource) as {
      seq: number | null;
    };
    return row.seq;
  }

  /**
   * The first sequence number a viewer of `stream` may be given, minus one. The
   * hider stream holds every run's hider-only events, so a team may only read
   * it from the start of the current hider epoch: the latest run start or hider
   * team change. Earlier runs reach a team that was seeking through its seeker
   * stream. Other streams have no floor.
   */
  floor(gameId: string, stream: string): number {
    if (stream !== "hider_team") return 0;
    const seq = (this.#epoch.get(gameId) as { seq: number }).seq;
    return Math.max(0, seq - 1);
  }

  /** Every item of `stream` that belongs to the run `runId`, in order. */
  ofRun(gameId: string, stream: string, runId: string): StreamItem[] {
    const rows = this.#ofRun.all(gameId, stream, runId) as unknown as Row[];
    return rows.map((r) =>
      itemOfStored(
        stream,
        r.seq,
        r.source_seq,
        r.type,
        JSON.parse(r.payload_json),
      )
    );
  }

  /**
   * The public items below the floor of `stream`, in order. A team that
   * hides reads the hider stream only from the current epoch, because earlier
   * runs' hider-only events are the other team's. What was public then (the
   * chat in Everyone, the lines and cards of the game) is the whole game's, so
   * the team has it too, and its feed is the seekers' feed. Empty for a stream
   * with no floor.
   */
  publicBelowFloor(gameId: string, stream: string): StreamItem[] {
    const floor = this.floor(gameId, stream);
    if (floor === 0) return [];
    const rows = this.#public.all(gameId, stream, floor) as unknown as Row[];
    return rows.map((r) =>
      itemOfStored(
        stream,
        r.seq,
        r.source_seq,
        r.type,
        JSON.parse(r.payload_json),
      )
    );
  }

  /** Up to `limit` items with `seq > after`, in order. */
  after(
    gameId: string,
    stream: string,
    after: number,
    limit: number,
  ): StreamItem[] {
    const rows = this.#after.all(
      gameId,
      stream,
      after,
      limit,
    ) as unknown as Row[];
    return rows.map((r) =>
      itemOfStored(
        stream,
        r.seq,
        r.source_seq,
        r.type,
        JSON.parse(r.payload_json),
      )
    );
  }
}
