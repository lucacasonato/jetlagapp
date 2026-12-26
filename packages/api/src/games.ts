// Game routes (05 §4.2): the per-viewer view that a device loads to resync, the
// one endpoint that takes every game action, and the scoped token the native
// courier sends deadline-critical actions with (05 §4.6.4).
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zStreamItem, zView } from "./realtime.ts";

const gameMember = { kind: "game", param: "gameId", as: "member" } as const;
const tags = ["games"] as const;
const gameId = z.string().min(1);

// -- the view ---------------------------------------------------------------

export const GAME_STATUSES = [
  "lobby",
  "in_progress",
  "completed",
  "abandoned",
] as const;

/** What the viewer is in the run being played. */
export const VIEWER_RUN_ROLES = ["hider", "seeker", "spectator"] as const;

export const RUN_STATUSES = ["done", "current", "next", "upcoming"] as const;

/** One entry of the hiding order. */
export const zRunSummary = z.object({
  /** 0-based position in the game. */
  index: z.int().min(0),
  teamId: z.string(),
  status: z.enum(RUN_STATUSES),
  /**
   * The run's hiding time, once the run is revealed. Before that only the
   * hider team's own events carry a score, so the view has none.
   */
  score: zDuration.nullable(),
});
export type RunSummary = z.infer<typeof zRunSummary>;

export const RUN_CLOCK_STATES = [
  "notStarted",
  "running",
  "paused",
  "stopped",
] as const;
export const RUN_PAUSE_REASONS = ["game", "rest", "move"] as const;

/** The run being played, as the viewer's room card shows it. */
export const zLiveRun = z.object({
  runId: z.string(),
  index: z.int().min(0),
  hiderTeamId: z.string(),
  phase: z.enum([
    "planning",
    "hiding_period",
    "seeking",
    "found_pending",
    "settlement",
    "scored",
    "aborted",
  ]),
  clock: z.object({
    state: z.enum(RUN_CLOCK_STATES),
    /** The hider clock as of `runningSince`, or as of the stop or pause. */
    elapsed: zDuration,
    runningSince: zInstant.nullable(),
    pauseReason: z.enum(RUN_PAUSE_REASONS).nullable(),
    /**
     * What the time bonus cards in the hider's hand are worth now. Only the
     * hider team's view has it; a seeker's and a spectator's has none (01 §9).
     */
    bonuses: z.object({ inHand: zDuration }).optional(),
  }),
  badges: z.object({
    /** A question waits for its answer. */
    pendingQuestion: z.boolean(),
    /** Curses in play. */
    curses: z.int().min(0),
  }),
});
export type LiveRun = z.infer<typeof zLiveRun>;

/** One viewer stream: its events from the floor the viewer may read, and where it ends. */
export const zViewStream = z.object({
  stream: z.string(),
  /** The last sequence number of the stream. Subscribe `from` it. */
  head: z.int().min(0),
  items: z.array(zStreamItem),
});

/**
 * `GET /v1/games/{gameId}/view`: everything this viewer may know, as of one
 * moment. The streams hold the projected events the viewer's own streams
 * hold, no more (the same items as `evs` and the catch-up pages), so a device
 * that resyncs from here and then subscribes from each `head` has seen what
 * a device that was never away has seen. The summary is derived from what
 * those events make public.
 */
export const zGameView = z.object({
  gameId,
  view: zView,
  membershipId: z.string(),
  asOf: zInstant,
  status: z.enum(GAME_STATUSES),
  role: z.enum(VIEWER_RUN_ROLES),
  runs: z.array(zRunSummary),
  run: zLiveRun.nullable(),
  /** After the game: the team with the best result, and its time. */
  winner: z.object({ teamId: z.string(), time: zDuration }).nullable(),
  streams: z.array(zViewStream),
});
export type GameView = z.infer<typeof zGameView>;

// -- the run report ---------------------------------------------------------

/**
 * `GET /v1/games/{gameId}/runs/{runId}/report`: a scored run as every member
 * may read it. The items are the run's events from the public (spectator)
 * stream, so they are the same for every member whatever team they are on,
 * and hold what the rules open at the end of the run and nothing more. The
 * score breakdown is the data of the last `RunScored` item (corrections add a
 * newer version), as in the streams.
 */
export const zRunReport = z.object({
  runId: z.string(),
  /** 0-based position in the game. */
  index: z.int().min(0),
  hiderTeamId: z.string(),
  items: z.array(zStreamItem),
});
export type RunReport = z.infer<typeof zRunReport>;

// -- intents ----------------------------------------------------------------

/**
 * One game action. The `Idempotency-Key` is the intent id. `payload` is the
 * intent's payload in the storage form of the event log, where an Instant is
 * `{"$instant": "..."}`, a Duration `{"$duration": "..."}` and a zoned time
 * `{"$zoned": "..."}`. The member that acts is the caller's, never the
 * body's.
 */
export const zIntentRequest = z.object({
  gameId,
  type: z.string().min(1).max(64),
  payload: z.record(z.string(), z.json()),
  /** The stream position the client based the action on. */
  basedOnSeq: z.int().min(0).optional(),
});
export type IntentRequest = z.infer<typeof zIntentRequest>;

/** What an accepted action answers (05 §4.2). */
export const zIntentReceipt = z.object({
  /** The intent id: the `Idempotency-Key`. */
  requestId: z.string(),
  accepted: z.literal(true),
  /** The server's receipt time. Deadlines are judged on it. */
  receivedAt: zInstant,
  /**
   * Where the effects appear in the caller's own class stream: the stream and
   * the last sequence number. `null` when the action wrote nothing there.
   */
  streamSeq: z.object({ stream: z.string(), seq: z.int().min(0) }).nullable(),
});
export type IntentReceipt = z.infer<typeof zIntentReceipt>;

export const zCourierToken = z.object({
  token: z.string(),
  expiresAt: zInstant,
});
export type CourierToken = z.infer<typeof zCourierToken>;

const intentErrors = problemErrors(
  "auth.forbidden",
  "request.invalid",
  "game.rule_violation",
  "server.unavailable",
);

export const gameRoutes = {
  view: route({
    method: "GET",
    path: "/v1/games/{gameId}/view",
    summary: "The game as this viewer may see it, to load or resync from",
    tags,
    policy: gameMember,
    input: z.object({ gameId }),
    output: zGameView,
    errors: problemErrors("auth.forbidden", "server.unavailable"),
  }),
  runReport: route({
    method: "GET",
    path: "/v1/games/{gameId}/runs/{runId}/report",
    summary: "The score breakdown and timeline of a scored run, for any member",
    tags,
    policy: gameMember,
    input: z.object({ gameId, runId: z.string().min(1) }),
    output: zRunReport,
    errors: problemErrors(
      "auth.forbidden",
      "game.run_not_found",
      "server.unavailable",
    ),
  }),
  intent: route({
    method: "POST",
    path: "/v1/games/{gameId}/intents",
    summary: "Send a game action",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: zIntentRequest,
    output: zIntentReceipt,
    errors: intentErrors,
  }),
  courierToken: route({
    method: "POST",
    path: "/v1/games/{gameId}/courier-token",
    summary:
      "A token for the native courier: it can send this game's actions and nothing else",
    tags,
    policy: gameMember,
    secretOutput: true,
    input: z.object({ gameId }),
    output: zCourierToken,
    errors: problemErrors("auth.forbidden", "server.unavailable"),
  }),
  courierIntent: route({
    method: "POST",
    path: "/v1/games/{gameId}/courier/intents",
    summary: "Send a game action with a courier token",
    tags,
    policy: { kind: "scopedToken", token: "courier", param: "gameId" },
    ownIdempotency: true,
    input: zIntentRequest,
    output: zIntentReceipt,
    errors: intentErrors,
  }),
};
