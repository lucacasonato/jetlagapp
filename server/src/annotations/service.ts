// Seekers' map annotations (SRV-22, 02 §4.6, §7.4). Seeker-private data: only
// the seeker side of the run being played reads or writes a run's
// annotations, and only its sockets get the `anns` frame. The route policy
// (`currentSeeker`) checks the side first; this service checks it again
// against the same state it writes under, together with the run.
//
// Offline merge: the id is `ann_<key of the create>`, edits are
// last-writer-wins on `editedAt` (capped at the receipt time), and a delete is
// final. A write that lost is answered with what is stored and
// `applied: false`.
//
// Retries: like game intents and the feed's writes, the answer is kept with
// the game in `intent_results` (request id `ann:<key>`), in the same
// transaction as the write, so an outbox that retries days later gets the
// first answer and nothing is applied twice.
import {
  type Annotation,
  ANNOTATION_LIMITS,
  type AnnotationList,
  type AnnotationReceipt,
  type AnnotationShape,
  zAnnotationReceipt,
} from "@jetlag/api";
import type { AnnotationItem, ServerFrame } from "@jetlag/api/realtime";
import { activeRun, type PlayState } from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { z } from "zod";
import { problem } from "../api/problems.ts";
import { instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import {
  bindViewer,
  type MembershipLookup,
  type ViewerBinding,
} from "../realtime/viewers.ts";
import { AnnotationStore, type StoredAnnotation } from "./store.ts";

/** The games, as the annotations need them: the play state. */
export interface AnnotationGames {
  game(gameId: string): Promise<{ state(): PlayState } | undefined>;
}

/**
 * Where changes go out. The gateway sends `frame` to the sockets subscribed
 * to the game whose current binding `accept`s, and to no one else.
 */
export interface AnnotationSink {
  publishToGame(
    gameId: string,
    accept: (binding: ViewerBinding) => boolean,
    frame: ServerFrame,
  ): void;
}

export interface AnnotationServiceOptions {
  db: DatabaseSync;
  games: AnnotationGames;
  members: MembershipLookup;
  clock: Clock;
  sink?: AnnotationSink;
  logger?: Logger;
}

/** Who writes, and the request. */
export interface WriteRequest {
  userId: string;
  gameId: string;
  runId: string;
  /** The `Idempotency-Key`. */
  key: string;
  /** Called when the answer is the stored one of an earlier request. */
  onReplay?: () => void;
}

interface Writer {
  membership: string;
  runId: string;
}

type Op = "create" | "update" | "delete";

/** What a write decided: the row as it is now, and whether it changed. */
interface Outcome {
  stored: StoredAnnotation;
  applied: boolean;
}

const toAnnotation = (a: StoredAnnotation): Annotation => ({
  id: a.id,
  runId: a.runId,
  shape: a.shape,
  createdBy: a.createdBy,
  createdAt: a.createdAt,
  updatedBy: a.updatedBy,
  editedAt: a.editedAt,
  deletedAt: a.deletedAt,
  rev: a.rev,
});

/** Only the seeker side follows annotations. */
const seekers = (binding: ViewerBinding): boolean =>
  binding.view === "seeker_side";

export class AnnotationService {
  readonly store: AnnotationStore;
  readonly #o: AnnotationServiceOptions;
  readonly #result: StatementSync;
  readonly #remember: StatementSync;

  constructor(options: AnnotationServiceOptions) {
    this.#o = options;
    this.store = new AnnotationStore(options.db);
    this.#result = options.db.prepare(
      `SELECT result_json FROM intent_results
       WHERE game_id = ? AND user_id = ? AND request_id = ?`,
    );
    this.#remember = options.db.prepare(
      `INSERT INTO intent_results (game_id, user_id, request_id, result_json, received_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
  }

  /**
   * The caller's membership if they are on the seeker side of `runId` and it
   * is the run being played. A hider, a spectator, a member who left and an
   * outsider get `auth.forbidden`. Any other run, past or unknown, is
   * `game.run_not_found`: annotations are not shared after the run (the
   * optional share in the run review, 02 §3.2, is not built).
   */
  async #access(
    userId: string,
    gameId: string,
    runId: string,
  ): Promise<Writer> {
    const game = await this.#o.games.game(gameId);
    if (game === undefined) throw problem("auth.forbidden");
    const state = game.state();
    const binding = bindViewer(
      state.game,
      this.#o.members.membershipOf(gameId, userId),
    );
    if (binding === null || !seekers(binding)) {
      throw problem("auth.forbidden");
    }
    const run = activeRun(state);
    if (run === undefined || run.id !== runId) {
      throw problem("game.run_not_found");
    }
    return { membership: binding.membership, runId };
  }

  async list(
    userId: string,
    gameId: string,
    runId: string,
    after?: number,
  ): Promise<AnnotationList> {
    await this.#access(userId, gameId, runId);
    const { store } = this;
    const head = store.head(gameId);
    const rows = after === undefined
      ? store.live(gameId, runId)
      : store.changes(gameId, runId, after);
    return { runId, items: rows.map(toAnnotation), head };
  }

  create(
    request: WriteRequest,
    input: { shape: AnnotationShape; editedAt?: Temporal.Instant },
  ): Promise<AnnotationReceipt> {
    const id = `ann_${request.key.toLowerCase()}`;
    return this.#write(request, "create", id, (writer, receivedAt) => {
      const { gameId, runId } = request;
      if (this.store.get(gameId, id) !== undefined) {
        // The key names another member's or another run's annotation.
        throw problem("annotation.id_conflict");
      }
      if (this.store.liveCount(gameId, runId) >= ANNOTATION_LIMITS.perRun) {
        throw problem("annotation.limit", {
          params: { max: ANNOTATION_LIMITS.perRun },
        });
      }
      const stored = this.store.insert({
        gameId,
        id,
        runId,
        shape: input.shape,
        createdBy: writer.membership,
        createdAt: receivedAt,
        updatedBy: writer.membership,
        editedAt: capped(input.editedAt, receivedAt),
      });
      return { stored, applied: true };
    });
  }

  update(
    request: WriteRequest,
    annotationId: string,
    input: { shape: AnnotationShape; editedAt?: Temporal.Instant },
  ): Promise<AnnotationReceipt> {
    return this.#write(
      request,
      "update",
      annotationId,
      (writer, receivedAt) => {
        const current = this.#find(request, annotationId);
        const editedAt = capped(input.editedAt, receivedAt);
        // A delete is final, and an older edit loses to the stored one.
        if (
          current.deletedAt !== null ||
          Temporal.Instant.compare(editedAt, current.editedAt) < 0
        ) {
          return { stored: current, applied: false };
        }
        const stored = this.store.write(current, {
          shape: input.shape,
          updatedBy: writer.membership,
          editedAt,
          deletedAt: null,
        });
        return { stored, applied: true };
      },
    );
  }

  delete(
    request: WriteRequest,
    annotationId: string,
  ): Promise<AnnotationReceipt> {
    return this.#write(
      request,
      "delete",
      annotationId,
      (writer, receivedAt) => {
        const current = this.#find(request, annotationId);
        if (current.deletedAt !== null) {
          return { stored: current, applied: false };
        }
        const stored = this.store.write(current, {
          shape: null,
          updatedBy: writer.membership,
          // Later than any edit, so the tombstone is what the clients keep.
          editedAt: Temporal.Instant.compare(receivedAt, current.editedAt) < 0
            ? current.editedAt
            : receivedAt,
          deletedAt: receivedAt,
        });
        return { stored, applied: true };
      },
    );
  }

  /**
   * Checks access, answers a retry from the stored result, or decides and
   * keeps the answer with the write. Applied changes go out afterwards.
   */
  async #write(
    request: WriteRequest,
    op: Op,
    target: string,
    decide: (writer: Writer, receivedAt: Temporal.Instant) => Outcome,
  ): Promise<AnnotationReceipt> {
    const receivedAt = this.#o.clock.now();
    const { userId, gameId, runId } = request;
    const writer = await this.#access(userId, gameId, runId);
    const requestId = `ann:${request.key.toLowerCase()}`;
    // What the request was, so a key reused for another one is refused.
    const what = `${op} ${runId} ${target}`;
    const seen = this.#result.get(gameId, userId, requestId) as
      | { result_json: string }
      | undefined;
    if (seen !== undefined) {
      const kept = JSON.parse(seen.result_json) as {
        what: string;
        receipt: unknown;
      };
      if (kept.what !== what) throw problem("idempotency.key_reused");
      request.onReplay?.();
      return z.decode(zAnnotationReceipt, kept.receipt as never);
    }
    const outcome = transaction(this.#o.db, () => {
      const outcome = decide(writer, receivedAt);
      const receipt: AnnotationReceipt = {
        annotation: toAnnotation(outcome.stored),
        applied: outcome.applied,
      };
      this.#remember.run(
        gameId,
        userId,
        requestId,
        JSON.stringify({
          what,
          receipt: z.encode(zAnnotationReceipt, receipt),
        }),
        instantToDb(receivedAt),
      );
      return { ...outcome, receipt };
    });
    this.#o.logger?.info("annotation.write", {
      gameId,
      runId,
      annotationId: outcome.stored.id,
      op,
      kind: outcome.stored.kind,
      membership: writer.membership,
      applied: outcome.applied,
    });
    if (outcome.applied) {
      // The frame's item is the wire form of the answer.
      const item = z.encode(zAnnotationReceipt, outcome.receipt)
        .annotation as AnnotationItem;
      this.#o.sink?.publishToGame(gameId, seekers, {
        t: "anns",
        game: gameId,
        run: runId,
        items: [item],
      });
    }
    return outcome.receipt;
  }

  #find(request: WriteRequest, id: string): StoredAnnotation {
    const current = this.store.get(request.gameId, id);
    if (current === undefined || current.runId !== request.runId) {
      throw problem("annotation.not_found");
    }
    return current;
  }
}

/** The writer's time, never later than the receipt. */
function capped(
  editedAt: Temporal.Instant | undefined,
  receivedAt: Temporal.Instant,
): Temporal.Instant {
  if (editedAt === undefined) return receivedAt;
  return Temporal.Instant.compare(editedAt, receivedAt) > 0
    ? receivedAt
    : editedAt;
}
