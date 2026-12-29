// The realtime protocol (05 §4.4): the frames of `wss://api.<domain>/v1/ws`.
// One JSON object per WebSocket text frame, discriminated by `t`. Times are
// RFC 9557 / Temporal strings, never epoch numbers. The server parses client
// frames with `zClientFrame`; clients may use `zServerFrame` to check theirs.
import { z } from "zod";
import { zAnnotationId, zAnnotationShape } from "./annotation-shape.ts";

/** The protocol version this build speaks. The server accepts `PROTO_MIN` to `PROTO`. */
export const PROTO = 2;
export const PROTO_MIN = 2;

/** WebSocket close codes. 4xxx is ours (RFC 6455 reserves 4000-4999 for apps). */
export const CLOSE = {
  /** A frame that is not valid JSON, not in the union, or too large. */
  badFrame: 4400,
  /** No valid `hello` in time, a bad token, or an expired one. */
  unauthenticated: 4401,
  /** The session was revoked, or the account may not use realtime. */
  forbidden: 4403,
  /** The send queue overflowed. The client resumes from its cursors. */
  backpressure: 4008,
  /** Two pings went unanswered. */
  heartbeat: 4408,
  /** `proto` is outside the supported range. */
  unsupportedProtocol: 4426,
  /** The server is going away (RFC 6455). */
  goingAway: 1001,
  /** The server failed while handling a frame. */
  internalError: 1011,
} as const;

/** Limits that both sides rely on (05 §4.4). */
export const LIMITS = {
  /** The first frame must be `hello` within this long. */
  helloTimeout: "PT5S",
  heartbeat: "PT20S",
  /** More events than this behind: `catchup` over HTTP instead of one `evs`. */
  maxWsCatchup: 200,
  /** More events than this behind: `resync` through `/view`. */
  maxHttpCatchup: 5000,
  maxFixesPerBatch: 120,
  /** Largest client frame, in bytes. */
  maxFrameBytes: 262_144,
  /** Send queue per socket. Overflow closes with `CLOSE.backpressure`. */
  queueBytes: 2_000_000,
  /** Deno reports queued bytes only, so the server enforces `queueBytes` alone. */
  queueFrames: 2_000,
} as const;

const zId = z.string().min(1).max(128);
const zStreamName = z.string().min(1).max(160);
/** `2026-12-22T18:11:00.123Z`. */
export const zWireInstant = z.iso.datetime({ offset: false, precision: 3 });
const zWireDuration = z.iso.duration();

// -- viewer classes and streams ---------------------------------------------

/**
 * What a member sees. The server picks it from the roster (05 §4.5); clients
 * only learn it. `spectator` is the public view.
 */
export const zView = z.enum(["hider_team", "seeker_side", "spectator"]);
export type View = z.infer<typeof zView>;

/**
 * One projected event in a viewer stream. `view` says how much of it this
 * viewer gets: `full`, `redacted` (no actor, fewer fields) or `revealed` (a D6
 * exception opened it). `data` is the projected payload and nothing else.
 */
export const zStreamItem = z.object({
  seq: z.number().int().min(1),
  at: zWireInstant,
  type: z.string(),
  view: z.enum(["full", "redacted", "revealed"]),
  runId: zId.optional(),
  actor: zId.optional(),
  revealedBy: z.string().optional(),
  /**
   * The event's position in the game log. It is what `CorrectionApplied`'s
   * `targetSeqs` refer to. Only items a viewer may match to those targets
   * carry it: every non-redacted item of the hider team stream, and items
   * revealed at the end of a run on the other streams. Never set on redacted
   * items or on `user_private` streams, so gaps between positions cannot
   * count events the viewer never sees.
   */
  logSeq: z.number().int().min(1).optional(),
  data: z.json(),
});
export type StreamItem = z.infer<typeof zStreamItem>;

/** The position a client has applied up to in one stream. */
export const zStreamCursor = z.object({
  stream: zStreamName,
  seq: z.number().int().min(0),
});
export type StreamCursor = z.infer<typeof zStreamCursor>;

// -- locations --------------------------------------------------------------

export const zFix = z.object({
  /** An Instant: device clock corrected by the known server offset. */
  at: zWireInstant,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** Accuracy in metres. */
  acc: z.number().min(0),
  spd: z.number().min(0).optional(),
  hdg: z.number().min(0).max(360).optional(),
  alt: z.number().optional(),
  altAcc: z.number().min(0).optional(),
  src: z.enum(["fg", "bg", "sig"]),
  /**
   * A made-up position of the location simulator (a test tool). Only a server
   * that is not in production keeps it; production drops it.
   */
  sim: z.literal(true).optional(),
});
export type Fix = z.infer<typeof zFix>;

/** Shared by WS `loc` and the HTTP batch upload (05 §4.4). */
export const zLocBatch = z.object({
  game: zId,
  batchSeq: z.number().int().min(0),
  fixes: z.array(zFix).min(1).max(LIMITS.maxFixesPerBatch),
  clockOffset: zWireDuration.optional(),
  battery: z.object({ level: z.number().min(0).max(1), charging: z.boolean() })
    .optional(),
});
export type LocBatch = z.infer<typeof zLocBatch>;

/** `POST /v1/games/{gameId}/locations`: the batch of a `loc` frame, with the game in the path. */
export const zLocUpload = zLocBatch.omit({ game: true }).extend({
  gameId: zId,
});
export type LocUpload = z.infer<typeof zLocUpload>;

/**
 * What the uploader learns. `sharing: false` means no position is wanted right
 * now (a pause, a rest period, no run): the device stops sampling.
 */
export const zLocAck = z.object({
  accepted: z.number().int().min(0),
  dropped: z.number().int().min(0),
  sharing: z.boolean(),
});
export type LocAck = z.infer<typeof zLocAck>;

/** One member's latest position as a viewer may see it. */
export const zLocItem = z.object({
  subject: zId,
  at: zWireInstant,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  acc: z.number().min(0),
  spd: z.number().min(0).optional(),
  hdg: z.number().min(0).max(360).optional(),
});
export type LocItem = z.infer<typeof zLocItem>;

// -- seekers' annotations ---------------------------------------------------

/**
 * One annotation as the `anns` frame carries it: the wire form of
 * `Annotation` (`annotations.ts`). `shape` is `null` once it is deleted.
 */
export const zAnnotationItem = z.object({
  id: zAnnotationId,
  runId: zId,
  shape: zAnnotationShape.nullable(),
  createdBy: zId,
  createdAt: zWireInstant,
  updatedBy: zId,
  editedAt: zWireInstant,
  deletedAt: zWireInstant.nullable(),
  rev: z.number().int().min(1),
});
export type AnnotationItem = z.infer<typeof zAnnotationItem>;

// -- client to server -------------------------------------------------------

export const zClientFrame = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("hello"),
    id: z.number().int(),
    proto: z.number().int(),
    /** `ios/2026.12.3` */
    client: z.string().max(64),
    token: z.string().min(1).max(4096),
  }),
  /** The answer to `reauth`. */
  z.object({ t: z.literal("auth"), token: z.string().min(1).max(4096) }),
  z.object({
    t: z.literal("sub"),
    id: z.number().int(),
    game: zId,
    /** What the client has applied, per stream. Without it the client only gets live events. */
    from: z.array(zStreamCursor).max(8).optional(),
  }),
  z.object({ t: z.literal("unsub"), id: z.number().int(), game: zId }),
  z.object({ t: z.literal("pong") }),
  /** Presence: `fg` decides push against in-app (05 §7). Never shared with other users. */
  z.object({
    t: z.literal("state"),
    fg: z.boolean(),
    /** Low-bandwidth mode: `locs` at most every 15 s. */
    low: z.boolean().optional(),
  }),
  z.object({
    t: z.literal("loc"),
    /** Answered with `ack` when set. */
    id: z.number().int().optional(),
    ...zLocBatch.shape,
  }),
]);
export type ClientFrame = z.infer<typeof zClientFrame>;

// -- server to client -------------------------------------------------------

/** The problem codes a frame can carry. The same catalog keys as HTTP. */
const zFrameError = z.enum([
  "request.invalid",
  "auth.unauthenticated",
  "auth.forbidden",
  "server.unavailable",
  "server.internal",
]);
export type FrameErrorCode = z.infer<typeof zFrameError>;

/**
 * What the map pipeline reports about one build (`map.build.progress`, 05
 * §10.6.1), without the job's own ids and without the result: the editor
 * fetches the outcome from `GET /v1/maps/{mapId}/builds/{buildId}`. `step` is
 * a pipeline step name and `code` a machine code the editor renders from the
 * catalog.
 */
export const zMapBuildEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("job.queued") }),
  z.object({
    type: z.literal("step.started"),
    step: z.string(),
    /** 1-based position of the step and the number of steps. */
    index: z.int().min(1),
    count: z.int().min(1),
  }),
  z.object({
    type: z.literal("step.progress"),
    step: z.string(),
    code: z.string(),
    bytes: z.int().min(0).optional(),
    totalBytes: z.int().min(0).optional(),
    count: z.int().min(0).optional(),
  }),
  z.object({
    type: z.literal("step.finished"),
    step: z.string(),
    cached: z.boolean(),
    duration: zWireDuration,
  }),
  z.object({ type: z.literal("job.succeeded") }),
  z.object({
    type: z.literal("job.failed"),
    step: z.string(),
    code: z.string(),
    params: z.record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean()]),
    ),
  }),
]);
export type MapBuildEvent = z.infer<typeof zMapBuildEvent>;

export const zServerFrame = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("welcome"),
    id: z.number().int(),
    sessionId: zId,
    serverNow: zWireInstant,
    /** The oldest client build the server still serves. */
    minClient: z.string(),
    heartbeat: zWireDuration,
  }),
  z.object({
    t: z.literal("subOk"),
    id: z.number().int(),
    game: zId,
    view: zView,
    /** The streams this socket now follows, with their current head. */
    streams: z.array(z.object({
      stream: zStreamName,
      head: z.number().int().min(0),
    })),
  }),
  /** A catch-up batch: items `from`, `from + 1`, ... of one stream, in order. */
  z.object({
    t: z.literal("evs"),
    game: zId,
    s: zStreamName,
    from: z.number().int().min(1),
    items: z.array(zStreamItem).min(1),
  }),
  /** One live event. */
  z.object({
    t: z.literal("ev"),
    game: zId,
    s: zStreamName,
    ...zStreamItem.shape,
  }),
  /** Too far behind for one batch: fetch the stream over HTTP, then dedupe by `(s, seq)`. */
  z.object({
    t: z.literal("catchup"),
    game: zId,
    s: zStreamName,
    from: z.number().int().min(0),
    url: z.string(),
  }),
  /** The cursor is useless (ahead of the stream, or too far behind): reload `/view`. */
  z.object({
    t: z.literal("resync"),
    game: zId,
    s: zStreamName,
    reason: z.enum(["cursor_ahead", "too_far_behind"]),
  }),
  /**
   * The viewer class changed (a new run), or the cursor lies before what this
   * viewer may read: drop local state of the stream and continue after `seq`.
   * It is 0, or the start of the current hider epoch for the hider stream.
   */
  z.object({
    t: z.literal("rebind"),
    game: zId,
    stream: zStreamName,
    seq: z.number().int().min(0),
    view: zView,
  }),
  /** The subscription ended on the server (the member left the game). */
  z.object({
    t: z.literal("subEnd"),
    game: zId,
    reason: z.enum(["left", "unsub"]),
  }),
  /**
   * Seekers' annotations that changed (02 §4.6). Only sockets on the seeker
   * side of the run being played get it. Apply an item when its `rev` is
   * newer than the one held; after a gap, list `?after=` the highest `rev`
   * held.
   */
  z.object({
    t: z.literal("anns"),
    game: zId,
    run: zId,
    items: z.array(zAnnotationItem).min(1),
  }),
  z.object({ t: z.literal("ping"), serverNow: zWireInstant }),
  /** Latest-wins positions, at most one frame per second per game (15 s in low-bandwidth mode). */
  z.object({
    t: z.literal("locs"),
    game: zId,
    items: z.array(zLocItem).min(1),
  }),
  /** A deploy is coming: keep local state, reconnect after `reconnectAfter`. */
  z.object({
    t: z.literal("drain"),
    expectedDowntime: zWireDuration,
    reconnectAfter: zWireDuration,
  }),
  /** The access token is about to expire: refresh over HTTP and send `auth`. */
  z.object({ t: z.literal("reauth") }),
  z.object({ t: z.literal("ack"), id: z.number().int() }),
  /**
   * `map.build.progress`: a map build moved on. It goes to the sockets of the
   * account that started the build, whatever game they follow, and to no one
   * else. `buildId` is the id the builds routes use.
   */
  z.object({
    t: z.literal("mapBuild"),
    mapId: zId,
    buildId: zId,
    /** The pipeline's event number: dense per job, repeated after a re-attach. */
    seq: z.number().int().min(1),
    at: zWireInstant,
    event: zMapBuildEvent,
  }),
  z.object({
    t: z.literal("err"),
    id: z.number().int().optional(),
    code: zFrameError,
    params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  }),
]);
export type ServerFrame = z.infer<typeof zServerFrame>;

// -- HTTP catch-up ----------------------------------------------------------

/** `GET /v1/games/{gameId}/streams/{stream}?from=&limit=`. The same items as `evs`. */
export const zStreamPage = z.object({
  stream: zStreamName,
  items: z.array(zStreamItem),
  /** The last sequence number of the stream when the page was read. */
  head: z.number().int().min(0),
  /** Pass as `from` for the next page, or `null` when this page reaches `head`. */
  nextFrom: z.number().int().min(0).nullable(),
});
export type StreamPage = z.infer<typeof zStreamPage>;
