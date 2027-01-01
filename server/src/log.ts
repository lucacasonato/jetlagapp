import { scrubText } from "@jetlag/api/scrub";
import { type Clock, zInstant } from "@jetlag/time";
import { z } from "zod";
import { LOG_LEVELS, type LogLevel } from "./config.ts";
import { activeTraceId } from "./otel.ts";

/**
 * Every log event and the fields it may carry (05 §9.3). Fields outside the
 * list are dropped and their names are reported in `droppedFields`.
 * Never add coordinates, tokens, email addresses, push tokens or signed URLs.
 */
export const LOG_EVENTS = {
  "server.starting": ["appEnv", "drivers", "otelEnabled"],
  "server.listening": ["host", "port"],
  "server.draining": ["expectedDowntime", "reconnectAfter", "sockets"],
  "server.drained": ["duration", "timedOut"],
  "server.drain_timeout": [],
  "server.stopped": [],
  "deploy.outage": ["outage", "boot", "from", "readyAt"],
  "deploy.announced": ["expectedAt", "expectedDowntime"],
  "deploy.checkpoint": ["database", "busy", "errorName"],
  "http.request": [
    "method",
    "route",
    "status",
    "duration",
    "userId",
    "gameId",
  ],
  "http.error": ["method", "route", "errorCode", "errorName"],
  "readiness.check_failed": ["check", "errorName"],
  "db.migrated": ["database", "from", "to"],
  "game.loaded": ["gameId", "seq", "snapshotSeq", "replayed"],
  "game.tick": ["gameId", "kind", "events", "lateness"],
  "game.tick_failed": ["gameId", "kind", "errorName"],
  "game.outage_grace": ["gameId", "window", "events"],
  "game.snapshot_unusable": ["gameId", "seq", "errorName"],
  "game.boot": ["games", "outageWindow"],
  "game.no_seed": ["gameId"],
  "game.geo_unavailable": ["gameId", "mapVersionId", "errorName"],
  "game.intent_crashed": ["gameId", "intentType", "errorName"],
  "game.system_check_failed": ["gameId", "errorName"],
  "game.end_game_detected": ["gameId"],
  "room.created": ["roomId", "userId"],
  "room.joined": ["roomId", "userId"],
  "room.left": ["roomId", "userId", "reason"],
  "room.deleted": ["roomId", "userId", "members"],
  "room.started": ["gameId", "teams", "members"],
  "room.start_failed": ["gameId"],
  "room.start_recovered": ["gameId"],
  "invite.created": ["roomId", "userId"],
  "invite.revoked": ["roomId", "count"],
  "invite.rejected": ["reason"],
  "clock.jump": ["deviation"],
  "map.build.submitted": ["buildId", "inputHash", "created"],
  "map.build.event": ["buildId", "seq", "type", "step", "code"],
  "map.build.stream_error": ["buildId", "errorName", "attempt"],
  "map.build.start_failed": ["mapId", "errorName"],
  "map.region.index_failed": ["errorName", "errorMessage"],
  "map.geofabrik.refused": ["host", "status", "errorName", "errorMessage"],
  "map.diff.unavailable": ["mapId", "errorName"],
  "map.published": ["mapId", "versionId", "warnings"],
  "map.imported": ["mapId", "versionId", "outcome", "dryRun", "uploaded"],
  "map.sweep_failed": ["errorName"],
  "map.blobs.collect_failed": ["errorName"],
  "geo.map.loaded": ["mapVersionId", "bytes"],
  "geo.map.evicted": ["mapVersionId", "bytes"],
  "geo.map.load_failed": ["mapVersionId", "errorName", "errorCode"],
  "geo.computed": [
    "gameId",
    "kind",
    "subject",
    "mapVersionId",
    "replayId",
    "status",
  ],
  "media.processed": ["mediaId", "outcome", "reason"],
  "media.process_failed": ["mediaId", "errorName", "attempt", "willRetry"],
  "feed.media_ready_failed": ["mediaId", "errorName"],
  // Never the shape: it holds coordinates and notes.
  "annotation.write": [
    "gameId",
    "runId",
    "annotationId",
    "op",
    "kind",
    "membership",
    "applied",
  ],
  "media.purged": ["mediaId"],
  "media.purge_failed": ["mediaId", "errorName"],
  "media.worker.listening": ["host", "port"],
  "media.worker.tools_missing": ["hint"],
  "media.worker.job": ["mediaId", "kind", "outcome", "reason", "duration"],
  "media.worker.job_failed": ["mediaId", "kind", "errorName"],
  "push.result": ["gameId", "deviceId", "platform", "status", "attempts"],
  "push.token_removed": ["deviceId", "platform"],
  "push.render_failed": ["messageId", "locale"],
  "push.failed": ["deviceId", "errorName"],
  "push.provider_disabled": ["platform", "variables"],
  "auth.session_created": ["userId", "sessionId", "deviceId", "platform"],
  "auth.session_revoked": ["userId", "sessionId", "reason"],
  // CI credentials from GitHub OIDC tokens (SEC-07). Never the token.
  "ci.token_issued": ["scope", "repository", "environment", "runId"],
  "ci.token_rejected": ["reason"],
  "ci.call": ["route", "principal", "scope", "outcome"],
  "admin.granted": ["adminId", "scopes"],
  "admin.disabled": ["adminId"],
  "admin.device_approved": ["adminId"],
  "admin.session_issued": ["adminId"],
  "auth.refresh_reuse": ["userId", "sessionId"],
  "ws.open": ["userId"],
  "ws.close": ["code", "userId"],
  "ws.error": ["errorName"],
  "location.flush_failed": ["errorName", "samples"],
  "retention.swept": ["sweep", "count"],
  "retention.sweep_failed": ["sweep", "errorName"],
  "location.purged": ["samples", "games"],
  "location.purge_failed": ["errorName"],
  "location.stale_push": ["gameId", "side"],
  "auth.code_sent": ["challengeId"],
  "auth.mail_failed": ["errorName"],
  // `addr` is a keyed hash of the recipient, never the address.
  "mail.recipient_rejected": ["addr", "status", "errorCode"],
  "mail.retry": ["reason", "status", "errorCode", "attempt"],
  "mail.failed": ["errorName", "reason", "status", "errorCode", "attempts"],
  "auth.rate_limited": ["scope"],
  // `auth.send_breaker_open` is the alert: too many mails went out too fast.
  "auth.send_breaker_open": ["count", "max", "window", "cooldown"],
  "auth.proof_refused": ["reason", "platform"],
  "auth.sign_in": ["userId", "method", "isNewUser"],
  "auth.passkey_registered": ["userId"],
  "auth.social_sign_in": ["provider", "userId", "created", "emailVerified"],
  "auth.social_rejected": ["provider", "reason"],
  "auth.apple_token_stored": ["userId"],
  "auth.apple_token_failed": ["userId", "reason"],
  // Never the answer, the challenge text or the import rows.
  "unlock.issued": ["userId", "editionId", "challengeId", "skipped"],
  "unlock.answer": ["userId", "editionId", "challengeId", "outcome"],
  "unlock.blocked": ["userId", "reason"],
  "unlock.disabled": ["reason"],
  "unlock.import": [
    "editionId",
    "importId",
    "dryRun",
    "added",
    "changed",
    "retired",
    "reactivated",
    "errors",
  ],
  "entitlement.changed": ["userId", "product", "source", "change"],
  "account.deleted": ["userId"],
  "account.delete_done": ["userId", "media"],
  "account.export_ready": ["userId", "exportId", "bytes"],
  "account.export_failed": ["userId", "exportId", "errorName", "errorCode"],
  "account.mail_failed": ["template", "errorName"],
  "account.apple_revoked": ["userId", "tokens"],
  "account.apple_revoke_failed": ["userId", "tokens", "reason", "attempts"],
  "account.apple_revoke_retry": ["userId", "attempt", "reason"],
  "job.failed": ["kind", "attempt", "errorName"],
  "job.runner_failed": ["errorName"],
  "client_error": [
    "fingerprint",
    "release",
    "nativeBuild",
    "kind",
    "platform",
    "errorName",
    "route",
    "count",
    "isNew",
    "userId",
  ],
  "client_error.resolved": ["fingerprint", "release"],
  "bundle.released": ["bundleId", "channel", "rolloutPercent", "created"],
  "bundle.rollout_set": ["bundleId", "channel", "rolloutPercent"],
  "bundle.rollout_frozen": [
    "bundleId",
    "channel",
    "rolloutPercent",
    "fingerprint",
    "events",
    "baseline",
    "sessions",
    "rule",
  ],
  "bundle.freeze_alert_failed": ["bundleId", "errorName"],
  "bundle.rollout_resumed": ["bundleId", "channel", "rolloutPercent"],
  "bundle.withdrawn": ["bundleId", "channel"],
  "bundle.observe_failed": ["errorName"],
} as const satisfies Record<string, readonly string[]>;

export type LogEvent = keyof typeof LOG_EVENTS;

/** Fields every event may carry. */
const COMMON_FIELDS = ["message", "traceId"] as const;

type FieldsOf<E extends LogEvent> =
  & { [K in (typeof LOG_EVENTS)[E][number]]?: unknown }
  & { [K in (typeof COMMON_FIELDS)[number]]?: string };

/** Key names that are never logged, even if someone adds them to an allow-list. */
const GEO_KEY =
  /^(lat|lng|lon|latitude|longitude|coords?|coordinates)$|^geo\./i;

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object" && !isJsonNative(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!GEO_KEY.test(k)) out[k] = scrub(v);
    }
    return out;
  }
  return value;
}

/** Temporal values and anything else with its own `toJSON` serialise themselves. */
function isJsonNative(value: object): boolean {
  return typeof (value as { toJSON?: unknown }).toJSON === "function";
}

/** The longest `errorMessage` kept. */
const ERROR_MESSAGE_CHARS = 300;

/**
 * An error's message, made safe to log as `errorMessage`: `scrubText` cuts
 * URLs to their path (no credentials, query string or fragment) and hides
 * tokens, emails, IP addresses and coordinates, and the text is one trimmed
 * line of at most 300 characters. Meant for errors of calls to a fixed host
 * (no user text in them); `undefined` for a non-error. A `cause` is appended,
 * as Deno puts the network detail there.
 */
export function safeErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const parts: string[] = [];
  for (
    let e: unknown = error;
    e instanceof Error && parts.length < 3;
    e = e.cause
  ) parts.push(e.message);
  const text = scrubText(parts.join(": ")).replace(/\s+/g, " ").trim();
  if (text === "") return undefined;
  return text.length > ERROR_MESSAGE_CHARS
    ? `${text.slice(0, ERROR_MESSAGE_CHARS - 1)}…`
    : text;
}

export type LogSink = (line: string) => void;

const consoleSink: LogSink = (line) => console.log(line);

const LEVEL_ORDER: Record<LogLevel, number> = Object.fromEntries(
  LOG_LEVELS.map((l, i) => [l, i]),
) as Record<LogLevel, number>;

export class Logger {
  readonly #clock: Clock;
  readonly #min: number;
  readonly #sink: LogSink;

  constructor(
    options: { clock: Clock; level?: LogLevel; sink?: LogSink },
  ) {
    this.#clock = options.clock;
    this.#min = LEVEL_ORDER[options.level ?? "info"];
    this.#sink = options.sink ?? consoleSink;
  }

  debug<E extends LogEvent>(event: E, fields?: FieldsOf<E>): void {
    this.#write("debug", event, fields);
  }
  info<E extends LogEvent>(event: E, fields?: FieldsOf<E>): void {
    this.#write("info", event, fields);
  }
  warn<E extends LogEvent>(event: E, fields?: FieldsOf<E>): void {
    this.#write("warn", event, fields);
  }
  error<E extends LogEvent>(event: E, fields?: FieldsOf<E>): void {
    this.#write("error", event, fields);
  }

  #write(level: LogLevel, event: LogEvent, fields: object = {}): void {
    if (LEVEL_ORDER[level] < this.#min) return;
    const allowed = new Set<string>([...LOG_EVENTS[event], ...COMMON_FIELDS]);
    const kept: Record<string, unknown> = {};
    const dropped: string[] = [];
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      if (allowed.has(key) && !GEO_KEY.test(key)) kept[key] = scrub(value);
      else dropped.push(key);
    }
    const record: Record<string, unknown> = {
      message: kept.message ?? event,
      level,
      timestamp: z.encode(zInstant, this.#clock.now()),
      event,
      traceId: kept.traceId ?? activeTraceId(),
      ...kept,
    };
    if (dropped.length > 0) record.droppedFields = dropped;
    this.#sink(JSON.stringify(record));
  }
}
