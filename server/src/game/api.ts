// The game routes' service (05 §4.2): the per-viewer view that a device loads
// to resync, and the one place a game action enters (`POST /intents`, with a
// session or a courier token).
//
// An action is judged by the rules at the receipt time. The caller's
// membership comes from the room, never from the body, and the
// `Idempotency-Key` is the intent id. Facts that only the server may supply
// (the position of the hider's anchor) are filled in here.
import type {
  GameView,
  IntentReceipt,
  IntentRequest as IntentBody,
  LiveRun,
  RunReport,
  RunSummary,
} from "@jetlag/api";
import {
  activeRun,
  clockStateOf,
  computeRunScore,
  FEED_INTENT_TYPES,
  type GeoFix,
  type GeoPoint,
  intentClass,
  liveCurses,
  openMoveWindow,
  type PinnedFix,
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  type Rejection,
  runHiderClock,
  type RunRecord,
  standingsOf,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { problem } from "../api/problems.ts";
import type { Json } from "../db/event-store.ts";
import type { MediaStore } from "../media/store.ts";
import type { MembershipLookup } from "../realtime/viewers.ts";
import { bindViewer } from "../realtime/viewers.ts";
import type { StreamStore } from "../realtime/streams.ts";
import type { Logger } from "../log.ts";
import {
  type GameActor,
  GameActorError,
  type IntentRequest,
  type SubmitResult,
} from "./actor.ts";
import { decodeJson } from "./codec.ts";
import type { GameRuntime } from "./runtime.ts";

/** One game as the routes need it: its state and a way to send an intent. */
export interface PlayGameHandle {
  state(): PlayState;
  submit(request: IntentRequest<PlayIntent>): Promise<SubmitResult>;
}

export interface PlayGameDirectory {
  /** `undefined` when there is no such game. */
  game(gameId: string): Promise<PlayGameHandle | undefined>;
}

/** The directory over the runtime. Feed, location and the game routes all use it. */
export function runtimePlayGames(
  runtime: Pick<GameRuntime<PlayState, PlayIntent, PlayEvent>, "actor">,
): PlayGameDirectory {
  return {
    async game(gameId) {
      const actor: GameActor<PlayState, PlayIntent, PlayEvent> | undefined =
        await runtime.actor(gameId);
      if (actor === undefined) return undefined;
      return {
        state: () => actor.state,
        submit: (request) => actor.submit(request),
      };
    },
  };
}

export interface GameApiOptions {
  games: PlayGameDirectory;
  members: MembershipLookup;
  streams: StreamStore;
  clock: Clock;
  logger?: Logger | undefined;
  /** The anchor's latest usable position, pinned into `DeclareStation`. */
  anchorFix?: (
    gameId: string,
    state: PlayState,
    at: Temporal.Instant,
  ) => GeoPoint | null;
  /**
   * The anchor's latest fix with its accuracy and capture time, pinned into
   * the actions that need the hider's position (the rules judge its age).
   */
  hiderFix?: (gameId: string, state: PlayState) => GeoFix | null;
  /**
   * The last known position of each active player, pinned into `Pause` and
   * `EndGameDay` so a resume can be checked against it (01 §3.7, §9).
   */
  resumeFixes?: (gameId: string, state: PlayState) => PinnedFix[];
  /** The member left the game: the room stops listing them. */
  onLeft?: (gameId: string, userId: string) => void;
  /**
   * The files of photo answers: checked before the answer goes to the rules,
   * committed to the game once it is in the log (05 §3.4 step 3).
   */
  media?: Pick<MediaStore, "get" | "markCommitted">;
}

/** Statuses of a file that may still be an answer. */
const ANSWER_FILE_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "uploading",
  "uploaded",
  "processing",
  "ready",
]);

/** The files a `SendAnswer` names, when it answers with a photo. */
function answerPhotoIds(
  type: string,
  payload: Record<string, unknown>,
): readonly string[] {
  if (type !== "SendAnswer") return [];
  const answer = payload["answer"] as
    | { kind?: unknown; mediaIds?: unknown }
    | undefined;
  if (answer?.kind !== "photo" || !Array.isArray(answer.mediaIds)) return [];
  return answer.mediaIds.filter((id): id is string => typeof id === "string");
}

/** The evidence lists of the intents that carry curse evidence (03 §2.9.6, §2.9.7). */
function evidenceLists(
  type: string,
  payload: Record<string, unknown>,
): readonly unknown[] {
  switch (type) {
    case "CastCurse":
    case "ClaimCurseClear":
    case "SatisfyCurseConstraint":
    case "SubmitSniperPhoto":
      return [payload["evidence"]];
    case "PlayDuplicate":
      return [
        (payload["cast"] as { evidence?: unknown } | undefined)?.evidence,
      ];
    default:
      return [];
  }
}

/** The files a curse intent names as photo or video evidence. */
function curseEvidenceIds(
  type: string,
  payload: Record<string, unknown>,
): readonly string[] {
  const ids: string[] = [];
  for (const list of evidenceLists(type, payload)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const e = item as { kind?: unknown; ref?: unknown } | null;
      if (
        e !== null && typeof e === "object" &&
        (e.kind === "photo" || e.kind === "video") &&
        typeof e.ref === "string"
      ) ids.push(e.ref);
    }
  }
  return ids;
}

const FAR_FUTURE_LIMIT = 1_000_000;

/** Actions whose payload carries the hider's position, which only the server may supply. */
const PINS_HIDER_FIX: ReadonlySet<string> = new Set([
  "AskQuestion",
  "RefreshComputation",
  "PlayRandomize",
]);

/** A refusal by the rules. Every `error.*` code is `game.rule_violation` with the code as a param. */
function violation(error: Rejection) {
  // Only a client may send an action, so "system only" is a refusal of the caller.
  if (error.code === "error.system_only") return problem("auth.forbidden");
  const params: Record<string, string | number> = { rule: error.code };
  for (const [key, value] of Object.entries(error.params ?? {})) {
    if (typeof value === "string" || typeof value === "number") {
      params[key] = value;
    }
  }
  return problem("game.rule_violation", { params });
}

export class GameApi {
  readonly #o: GameApiOptions;

  constructor(options: GameApiOptions) {
    this.#o = options;
  }

  async #open(userId: string, gameId: string) {
    const membership = this.#o.members.membershipOf(gameId, userId);
    const game = await this.#o.games.game(gameId);
    if (membership === undefined || game === undefined) {
      throw problem("auth.forbidden");
    }
    const binding = bindViewer(game.state().game, membership);
    if (binding === null) throw problem("auth.forbidden");
    return { game, membership, binding };
  }

  /** A photo answer names the sender's own files of this game, made for answers. */
  #checkAnswerFiles(
    userId: string,
    gameId: string,
    ids: readonly string[],
    purpose: "answer_photo" | "evidence" = "answer_photo",
  ): void {
    for (const id of ids) {
      const record = this.#o.media?.get(id);
      if (
        record === undefined || record.ownerUserId !== userId ||
        record.gameId !== gameId || record.purpose !== purpose ||
        !ANSWER_FILE_STATUSES.has(record.status)
      ) {
        throw violation({ code: "error.answer_file_unavailable" });
      }
    }
  }

  // -- the view --------------------------------------------------------------

  async view(userId: string, gameId: string): Promise<GameView> {
    const { game, membership, binding } = await this.#open(userId, gameId);
    const state = game.state();
    const now = this.#o.clock.now();
    const { streams } = this.#o;
    return {
      gameId,
      view: binding.view,
      membershipId: membership,
      asOf: now,
      status: state.game.status,
      role: binding.view === "hider_team"
        ? "hider"
        : binding.view === "seeker_side"
        ? "seeker"
        : "spectator",
      runs: runsOf(state),
      run: liveRunOf(state, now, binding.view === "hider_team"),
      winner: winnerOf(state),
      streams: binding.streams.map((stream) => {
        // Never below the floor of the stream, as in the catch-up pages.
        const floor = streams.floor(gameId, stream);
        return {
          stream,
          head: streams.head(gameId, stream),
          // Below the floor only what was public: the game's own history.
          items: [
            ...streams.publicBelowFloor(gameId, stream),
            ...streams.after(gameId, stream, floor, FAR_FUTURE_LIMIT),
          ],
        };
      }),
    };
  }

  // -- the run report --------------------------------------------------------

  /**
   * A scored run's events as the public stream holds them, for any member.
   * The spectator stream is the one every viewer class may read, so the
   * report is the same for both teams and carries only what the rules open to
   * everyone. A run that is not scored, or that does not exist, is refused the
   * same way.
   */
  async runReport(
    userId: string,
    gameId: string,
    runId: string,
  ): Promise<RunReport> {
    const { game } = await this.#open(userId, gameId);
    const run = game.state().runs.find((r) => r.id === runId);
    if (run === undefined || run.phase !== "scored") {
      throw problem("game.run_not_found");
    }
    return {
      runId: run.id,
      index: run.index,
      hiderTeamId: run.hiderTeamId,
      items: this.#o.streams.ofRun(gameId, "spectator", run.id),
    };
  }

  // -- intents ---------------------------------------------------------------

  /**
   * Sends one action to the game. `key` is the `Idempotency-Key`. A repeated
   * key returns the first outcome, with the first receipt time: the game's
   * `intent_results` are the durable answer, whichever route the retry
   * arrives on. `onReplay` is called when the outcome is a repeat.
   */
  async intent(
    userId: string,
    gameId: string,
    key: string,
    body: Omit<IntentBody, "gameId">,
    receivedAt: Temporal.Instant,
    onReplay?: () => void,
  ): Promise<IntentReceipt> {
    const { game, membership, binding } = await this.#open(userId, gameId);
    // System intents are the server's. Chat has its own routes, which check
    // files and mentions.
    if (
      intentClass(body.type) === "system" || FEED_INTENT_TYPES.has(body.type)
    ) throw problem("auth.forbidden");

    let payload = decodeJson(body.payload as Json) as Record<string, unknown>;
    if (body.type === "DeclareStation") {
      // The anchor's fix is the server's to pin (01 §8.2).
      payload = {
        ...payload,
        anchorFix: this.#o.anchorFix?.(gameId, game.state(), receivedAt) ??
          null,
      };
    }
    if (body.type === "Pause" || body.type === "EndGameDay") {
      // Whatever the client sent: the pinned positions are the server's.
      payload = {
        ...payload,
        resumeFixes: this.#o.resumeFixes?.(gameId, game.state()) ?? [],
      };
    }
    if (PINS_HIDER_FIX.has(body.type)) {
      payload = {
        ...payload,
        hiderFix: this.#o.hiderFix?.(gameId, game.state()) ?? null,
      };
    }
    if (body.type === "SendAnswer" && payload["how"] === "asserted") {
      // An asserted answer is checked against the server's own anchor fix (§4.7).
      payload = {
        ...payload,
        serverAnchorFix: this.#o.hiderFix?.(gameId, game.state()) ?? null,
      };
    }
    const photos = answerPhotoIds(body.type, payload);
    if (photos.length > 0) this.#checkAnswerFiles(userId, gameId, photos);
    const evidence = curseEvidenceIds(body.type, payload);
    if (evidence.length > 0) {
      this.#checkAnswerFiles(userId, gameId, evidence, "evidence");
    }
    const intent = {
      type: body.type,
      payload,
      intentId: key,
    } as unknown as PlayIntent;

    let result: SubmitResult;
    try {
      result = await game.submit({
        intent,
        userId,
        actor: membership as IntentRequest<PlayIntent>["actor"],
        receivedAt,
      });
    } catch (error) {
      if (
        error instanceof GameActorError && error.code === "game.actor_stopped"
      ) throw problem("server.unavailable");
      // A payload of the wrong shape can make the rules throw. It is the
      // caller's, so it is a bad request, and nothing was written.
      this.#o.logger?.warn("game.intent_crashed", {
        gameId,
        intentType: body.type,
        errorName: error instanceof Error ? error.name : "unknown",
      });
      throw problem("request.invalid");
    }
    if (result.replayed) onReplay?.();
    if (!result.ok) throw violation(result.error);

    if (body.type === "LeaveGame") this.#o.onLeft?.(gameId, userId);
    // The answer is in the log: its photos belong to the game now, and the
    // hash they were committed with is the one they must match.
    for (const id of [...photos, ...evidence]) {
      this.#o.media?.markCommitted(id, result.receivedAt);
    }

    const stream = binding.streams[0];
    const first = result.seqs[0];
    const last = result.seqs.at(-1);
    const seq = first === undefined || last === undefined
      ? null
      : this.#o.streams.lastFor(gameId, stream, first, last);
    return {
      requestId: key,
      accepted: true,
      receivedAt: result.receivedAt,
      streamSeq: seq === null ? null : { stream, seq },
    };
  }
}

// -- the summary: what the viewer's room card needs -------------------------

/** The hiding order, repeated for each rotation, with where each run stands. */
function runsOf(state: PlayState): RunSummary[] {
  const order = state.game.hidingOrder;
  if (order.length === 0) return [];
  const total = order.length * state.settings.rotations;
  const active = activeRun(state);
  const last = state.runs.at(-1);
  const current = active !== undefined
    ? active.index
    : state.game.status === "completed"
    ? total
    : last === undefined
    ? -1
    : last.index + 1;
  const out: RunSummary[] = [];
  for (let index = 0; index < total; index++) {
    const run = state.runs[index];
    out.push({
      index,
      teamId: order[index % order.length]!,
      status: index < current
        ? "done"
        : index === current
        ? "current"
        : index === current + 1
        ? "next"
        : "upcoming",
      // The score is public once the run is revealed, which is when it is scored.
      score: run?.phase === "scored" && run.scoring.score !== null
        ? run.scoring.score.total
        : null,
    });
  }
  return out;
}

function liveRunOf(
  state: PlayState,
  now: Temporal.Instant,
  hiderTeam: boolean,
): LiveRun | null {
  const run = activeRun(state);
  if (run === undefined) return null;
  return {
    runId: run.id,
    index: run.index,
    hiderTeamId: run.hiderTeamId,
    phase: run.phase,
    clock: clockOf(state, run, now, hiderTeam),
    badges: {
      pendingQuestion: run.questions.some((q) =>
        q.status === "pending" || q.status === "overdue"
      ),
      curses: liveCurses(state).length,
    },
  };
}

/**
 * The hider clock, public to both sides (01 §3.1). What the time bonus cards in
 * hand are worth is the hider team's alone (01 §9): the other views carry no
 * `bonuses` field at all.
 */
function clockOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
  hiderTeam: boolean,
): LiveRun["clock"] {
  const elapsed = runHiderClock(state, run, now);
  const bonuses = hiderTeam
    ? {
      bonuses: {
        inHand: computeRunScore({
          size: state.settings.size,
          hiderClock: elapsed,
          awards: run.scoring.awards as Parameters<
            typeof computeRunScore
          >[0]["awards"],
          hand: run.deck.hand,
          assignments: run.scoring.assignments,
          tinyHomeCasts: run.zones.filter((z) => z.cause === "tiny_home")
            .length,
          computedAt: now,
        }).handBonus,
      },
    }
    : {};
  if (run.seekingStartedAt === null) {
    return {
      state: "notStarted",
      elapsed,
      runningSince: null,
      pauseReason: null,
      ...bonuses,
    };
  }
  if (run.stoppedAt !== null) {
    return {
      state: "stopped",
      elapsed,
      runningSince: null,
      pauseReason: null,
      ...bonuses,
    };
  }
  const game = clockStateOf(state.game);
  const reason = game === "paused"
    ? "game"
    : game === "resting"
    ? "rest"
    : openMoveWindow(run) !== undefined
    ? "move"
    : null;
  return reason === null
    ? {
      state: "running",
      elapsed,
      runningSince: now,
      pauseReason: null,
      ...bonuses,
    }
    : {
      state: "paused",
      elapsed,
      runningSince: null,
      pauseReason: reason,
      ...bonuses,
    };
}

function winnerOf(
  state: PlayState,
): { teamId: string; time: Temporal.Duration } | null {
  if (state.game.status !== "completed") return null;
  const standings = standingsOf(state);
  const winner = standings.teams.find((t) => t.rank === 1);
  return winner === undefined
    ? null
    : { teamId: winner.teamId, time: winner.best };
}
