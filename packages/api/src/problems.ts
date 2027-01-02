// Problem codes and the RFC 9457 body (05 §4.3). Responses carry codes and
// params only: no `title`, no `detail`. Clients render `error.<code>` from the
// message catalog with `params`.
import { z } from "zod";

/**
 * Every top-level problem the API can answer with. `status` is the HTTP
 * status, `type` the slug of the problem type URI (`<base>/problems/<type>`).
 * Later tasks add their domain codes here.
 */
export const PROBLEMS = {
  "request.malformed": { status: 400, type: "bad-request" },
  "request.invalid": { status: 422, type: "validation" },
  "request.too_large": { status: 413, type: "bad-request" },
  "idempotency.key_missing": { status: 400, type: "bad-request" },
  "idempotency.key_invalid": { status: 400, type: "bad-request" },
  "idempotency.key_reused": { status: 422, type: "idempotency" },
  "idempotency.in_progress": { status: 409, type: "idempotency" },
  "auth.unauthenticated": { status: 401, type: "auth" },
  "auth.forbidden": { status: 403, type: "auth" },
  "auth.email_unverified": { status: 403, type: "auth" },
  "auth.entitlement_required": { status: 403, type: "auth" },
  "auth.refresh_invalid": { status: 401, type: "auth" },
  "auth.code_invalid": { status: 422, type: "auth" },
  "auth.code_expired": { status: 422, type: "auth" },
  "auth.link_invalid": { status: 404, type: "not-found" },
  "auth.passkey_invalid": { status: 422, type: "auth" },
  "auth.identity_invalid": { status: 401, type: "auth" },
  "auth.email_in_use": { status: 409, type: "auth" },
  // A code is only sent with a proof (SEC-02): none came, or it was wrong,
  // expired or used before. The client asks for a new challenge and retries.
  "auth.proof_required": { status: 422, type: "auth" },
  "auth.proof_invalid": { status: 422, type: "auth" },
  // The global send breaker is open. Param: `retryAfter` in seconds.
  "auth.sends_paused": { status: 503, type: "server" },
  // The action needs a passkey or email-code sign-in from the last 5 minutes.
  // Params: `maxAge` (a duration) and `methods`. Re-authenticate, then retry
  // with the same idempotency key.
  "auth.step_up_required": { status: 403, type: "auth" },
  // Device-code sign-in of the admin CLI (RFC 8628 style).
  "auth.device_pending": { status: 400, type: "auth" },
  "auth.device_slow_down": { status: 429, type: "rate-limit" },
  "auth.device_expired": { status: 410, type: "gone" },
  "auth.device_code_invalid": { status: 404, type: "not-found" },
  // The GitHub Actions OIDC token of a CI run was not accepted (SEC-07). One
  // code for every reason, so the answer does not say which check failed.
  "auth.ci_token_invalid": { status: 401, type: "auth" },
  "device.not_found": { status: 404, type: "not-found" },
  "push.invalid_registration": { status: 422, type: "validation" },
  "stream.resync_required": { status: 410, type: "gone" },
  "route.not_found": { status: 404, type: "not-found" },
  "route.method_not_allowed": { status: 405, type: "not-found" },
  "rate_limit.exceeded": { status: 429, type: "rate-limit" },
  "media.invalid_request": { status: 422, type: "validation" },
  "media.type_not_allowed": { status: 422, type: "validation" },
  "media.too_large": { status: 422, type: "validation" },
  "media.size_mismatch": { status: 422, type: "validation" },
  "media.hash_mismatch": { status: 422, type: "validation" },
  "media.parts_mismatch": { status: 409, type: "media" },
  "media.incomplete": { status: 409, type: "media" },
  "media.state_invalid": { status: 409, type: "media" },
  "media.not_found": { status: 404, type: "not-found" },
  "media.unavailable": { status: 503, type: "server" },
  "unlock.edition_not_found": { status: 404, type: "not-found" },
  "unlock.already_unlocked": { status: 409, type: "unlock" },
  "unlock.revoked": { status: 403, type: "unlock" },
  "unlock.cooldown": { status: 429, type: "rate-limit" },
  "unlock.locked_out": { status: 429, type: "rate-limit" },
  "unlock.attempt_limit": { status: 429, type: "rate-limit" },
  "unlock.skip_limit": { status: 429, type: "rate-limit" },
  "unlock.no_entries": { status: 409, type: "unlock" },
  "unlock.challenge_not_found": { status: 404, type: "not-found" },
  "unlock.challenge_expired": { status: 410, type: "unlock" },
  "unlock.challenge_answered": { status: 409, type: "unlock" },
  "unlock.import_invalid": { status: 422, type: "validation" },
  "unlock.edition_conflict": { status: 409, type: "unlock" },
  "unlock.entry_not_found": { status: 404, type: "not-found" },
  "unlock.coverage_too_low": { status: 409, type: "unlock" },
  "admin.game_not_found": { status: 404, type: "not-found" },
  // The RNG seed stays secret until the game has ended (01 §8.4).
  "admin.game_not_ended": { status: 409, type: "admin" },
  "admin.seed_unavailable": { status: 409, type: "admin" },
  "admin.geo_unavailable": { status: 503, type: "server" },
  // Ending load test games (SRV-15).
  "admin.production_refused": { status: 403, type: "admin" },
  "admin.end_unavailable": { status: 503, type: "server" },
  // Importing a prebuilt map (SRV-21). `import_invalid`: a file is missing or
  // does not match the manifest, or the bundle does not read. `owner_invalid`:
  // the owner is no active admin. `import_conflict`: the map has another
  // owner, or the version belongs to another map.
  "admin.import_unavailable": { status: 503, type: "server" },
  "admin.import_invalid": { status: 422, type: "validation" },
  "admin.owner_invalid": { status: 422, type: "validation" },
  "admin.import_conflict": { status: 409, type: "admin" },
  // The release routes (05 §10.6).
  "bundle.object_missing": { status: 422, type: "validation" },
  "bundle.too_large": { status: 422, type: "validation" },
  "bundle.sha_mismatch": { status: 422, type: "validation" },
  "bundle.signature_invalid": { status: 422, type: "validation" },
  "bundle.id_conflict": { status: 409, type: "bundle" },
  "bundle.not_found": { status: 404, type: "not-found" },
  "bundle.frozen": { status: 409, type: "bundle" },
  "room.map_unavailable": { status: 422, type: "validation" },
  "room.expansion_locked": { status: 409, type: "room" },
  "room.already_started": { status: 409, type: "room" },
  "room.deleted": { status: 410, type: "room" },
  "room.full": { status: 409, type: "room" },
  "room.start_blocked": { status: 409, type: "room" },
  "room.start_rejected": { status: 409, type: "room" },
  "room.team_limit": { status: 409, type: "room" },
  "room.team_not_found": { status: 404, type: "not-found" },
  "room.member_not_found": { status: 404, type: "not-found" },
  "room.shuffle_needs_teams": { status: 409, type: "room" },
  "invite.invalid": { status: 404, type: "not-found" },
  "invite.limit": { status: 409, type: "room" },
  "map.not_found": { status: 404, type: "not-found" },
  "map.version_not_found": { status: 404, type: "not-found" },
  "map.build_not_found": { status: 404, type: "not-found" },
  // A curation action names a feature, station or category that the build does not have. Param: `ref`.
  "map.feature_not_found": { status: 404, type: "not-found" },
  // A curation request names a category that has no features to decide on, or one the action does not apply to. Param: `category`.
  "map.category_unknown": { status: 422, type: "validation" },
  // The draft changed since the request's `baseRevision`. `params.revision` is the current one.
  "map.draft_conflict": { status: 409, type: "map" },
  // Another session holds the edit lock.
  "map.draft_locked": { status: 409, type: "map" },
  "map.patch_invalid": { status: 422, type: "validation" },
  "map.draft_invalid": { status: 422, type: "validation" },
  "map.draft_incomplete": { status: 422, type: "validation" },
  "map.nothing_to_undo": { status: 409, type: "map" },
  "map.nothing_to_redo": { status: 409, type: "map" },
  "map.build_not_ready": { status: 409, type: "map" },
  // A build of the map is still running, so it cannot be deleted yet.
  "map.build_running": { status: 409, type: "map" },
  // The draft or the published version changed after the build started.
  "map.build_stale": { status: 409, type: "map" },
  "map.validation_blocked": { status: 422, type: "map" },
  "map.warnings_unacknowledged": { status: 422, type: "map" },
  // The same content is already published, in this map or another.
  "map.version_exists": { status: 409, type: "map" },
  // A version cannot be used for this (a preview in a real room, a private map).
  "map.version_unusable": { status: 409, type: "map" },
  // The author marked this version wrong. Pinning it needs a confirmation.
  "map.version_deprecated": { status: 409, type: "map" },
  // The rules refused a game action. `params.rule` is the rules code, such as
  // `error.not_hider_team`; the client renders it from the game catalog.
  "game.rule_violation": { status: 409, type: "rule-violation" },
  // The run has no report: it is not scored yet, or the game has no such run.
  // The answer is the same for both, so it says nothing about a run in play.
  "game.run_not_found": { status: 404, type: "not-found" },
  // Seekers' annotations (02 §4.6). `limit`: the run has as many live
  // annotations as it may hold. `id_conflict`: the id (from the
  // Idempotency-Key) belongs to another member's or another run's annotation.
  "annotation.not_found": { status: 404, type: "not-found" },
  "annotation.limit": { status: 409, type: "rule-violation" },
  "annotation.id_conflict": { status: 409, type: "rule-violation" },
  "feed.not_a_member": { status: 403, type: "auth" },
  "feed.read_only": { status: 403, type: "auth" },
  "feed.unavailable": { status: 409, type: "rule-violation" },
  "feed.channel_unknown": { status: 404, type: "not-found" },
  "feed.channel_forbidden": { status: 403, type: "auth" },
  "feed.message_unknown": { status: 404, type: "not-found" },
  "feed.not_author": { status: 403, type: "auth" },
  "feed.message_deleted": { status: 409, type: "rule-violation" },
  "feed.not_editable": { status: 409, type: "rule-violation" },
  "feed.edit_window_over": { status: 409, type: "rule-violation" },
  "feed.not_voice": { status: 409, type: "rule-violation" },
  "feed.soft_block": { status: 409, type: "rule-violation" },
  "feed.hider_location_private": { status: 409, type: "rule-violation" },
  "feed.reaction_limit": { status: 409, type: "rule-violation" },
  "feed.reply_unknown": { status: 422, type: "validation" },
  "feed.mentions_invalid": { status: 422, type: "validation" },
  "feed.emoji_invalid": { status: 422, type: "validation" },
  "feed.text_empty": { status: 422, type: "validation" },
  "feed.text_too_long": { status: 422, type: "validation" },
  "feed.text_invalid": { status: 422, type: "validation" },
  "feed.text_html": { status: 422, type: "validation" },
  "feed.text_too_complex": { status: 422, type: "validation" },
  "feed.link_unsafe": { status: 422, type: "validation" },
  "feed.media_count": { status: 422, type: "validation" },
  "feed.media_duplicate": { status: 422, type: "validation" },
  "feed.media_unavailable": { status: 422, type: "validation" },
  "feed.voice_duration": { status: 422, type: "validation" },
  "feed.location_invalid": { status: 422, type: "validation" },
  "feed.location_label_invalid": { status: 422, type: "validation" },
  "server.internal": { status: 500, type: "server" },
  "server.unavailable": { status: 503, type: "server" },
  // A deploy is draining the server (05 §10.4). Sent with `Retry-After`.
  "server.restarting": { status: 503, type: "server" },
} as const satisfies Record<string, { status: number; type: string }>;

export type ProblemCode = keyof typeof PROBLEMS;

export const PROBLEM_CODES = Object.keys(PROBLEMS) as [
  ProblemCode,
  ...ProblemCode[],
];

export function isProblemCode(code: string): code is ProblemCode {
  return Object.hasOwn(PROBLEMS, code);
}

/**
 * Codes for single fields, listed in `errors[]`. The `time.*` codes come from
 * the codecs in `@jetlag/time`, the `validation.*` ones from Zod issue kinds.
 */
export const FIELD_ERROR_CODES = [
  "validation.required",
  "validation.invalid_type",
  "validation.invalid_value",
  "validation.invalid_format",
  "validation.invalid_union",
  "validation.too_small",
  "validation.too_big",
  "validation.not_multiple_of",
  "validation.unrecognized_keys",
  "validation.custom",
  "time.invalid_instant",
  "time.invalid_duration",
  "time.duration_calendar_unit",
  "time.invalid_zoned",
  "time.offset_mismatch",
  "time.invalid_plain_time",
  "time.invalid_time_zone",
] as const;

export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];

export function isFieldErrorCode(code: string): code is FieldErrorCode {
  return (FIELD_ERROR_CODES as readonly string[]).includes(code);
}

/** Message parameters. Flat, so catalogs can use them directly. */
export const zProblemParams = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);
export type ProblemParams = z.infer<typeof zProblemParams>;

export const zFieldError = z.object({
  /** JSON Pointer into the request input (path parameters, then query or body). */
  pointer: z.string(),
  code: z.enum([...FIELD_ERROR_CODES, ...PROBLEM_CODES]),
  params: zProblemParams,
}).strict();
export type FieldError = z.infer<typeof zFieldError>;

export const zProblem = z.object({
  type: z.string(),
  status: z.number().int(),
  code: z.enum(PROBLEM_CODES),
  params: zProblemParams,
  instance: z.string().optional(),
  traceId: z.string().optional(),
  requestId: z.string(),
  errors: z.array(zFieldError).optional(),
}).strict();
export type Problem = z.infer<typeof zProblem>;

/** The data carried by a typed problem (`ORPCError.data`). */
export const zProblemData = z.object({
  params: zProblemParams.optional(),
  errors: z.array(zFieldError).optional(),
}).strict();
export type ProblemData = z.infer<typeof zProblemData>;

export function problemStatus(code: ProblemCode): number {
  return PROBLEMS[code].status;
}

/** `<base>/<type>` with exactly one slash between them. */
export function problemTypeUri(code: ProblemCode, base: string): string {
  return `${base.replace(/\/+$/, "")}/${PROBLEMS[code].type}`;
}
