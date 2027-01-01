// What happens to every table of both databases when an account is deleted
// (05 §5.6, §13). The deletion runs from this list, so the list and the
// behaviour cannot drift. A test reads the columns of every table from the
// migrations and fails for a table or column that is not listed, or listed
// but gone. A new table or column therefore needs a decision here before the
// build passes.
//
// The user row stays as a tombstone: its id is the pseudonym that game
// histories keep ("Deleted player", message `account.deletedPlayer.name`).
// Everything that can say who the person is or where they were goes.
//
// Rules run in order, children before parents. `tx` rules run in the one
// transaction on `main.db` (`AccountData.deleteAccount`). `job` rules run in
// the deletion job (`account.delete`) after the files are removed from the
// bucket.

export type ColumnAction = "delete" | "anonymise" | "retain";

export interface ColumnPolicy {
  action: ColumnAction;
  reason: string;
}

/** Values the `where` and `set` SQL can refer to, as `$name`. */
export type RuleParam =
  | "userId"
  | "now"
  /** JSON array of the user's device ids. */
  | "deviceIds"
  /** JSON array of the user's contact ids. */
  | "contactIds"
  /** JSON array of the user's contact values (email addresses). */
  | "contactValues";

interface Base {
  database: "main" | "ephemeral";
  table: string;
  /** SQL condition that selects the rows of the user. */
  where?: string;
}

/** The user's rows are removed. Every column goes with them. */
export interface DeleteRule extends Base {
  rows: "delete";
  phase: "tx" | "job";
  where: string;
  reason: string;
}

/**
 * The user's rows stay, with the personal columns replaced. Columns whose
 * action is `delete` or `anonymise` must be assigned in `set`.
 */
export interface AnonymiseRule extends Base {
  rows: "anonymise";
  where: string;
  /** `SET` clause run in the transaction. */
  setTx?: string;
  /** `SET` clause run by the job, after the bucket objects are gone. */
  setJob?: string;
  reason: string;
  columns: Record<string, ColumnPolicy>;
}

/** Nothing changes. Every column says why it can stay. */
export interface RetainRule extends Base {
  rows: "retain";
  reason: string;
  columns: Record<string, ColumnPolicy>;
}

export type TableRule = DeleteRule | AnonymiseRule | RetainRule;

/** `{a: {action, reason}, b: ...}` for a list of column names with one reason. */
function cols(
  action: ColumnAction,
  names: string,
  reason: string,
): Record<string, ColumnPolicy> {
  return Object.fromEntries(
    names.split(",").map((n) => [n.trim(), { action, reason }]),
  );
}

const keep = (names: string, reason: string) => cols("retain", names, reason);
const scrub = (names: string, reason: string) =>
  cols("anonymise", names, reason);

const USER = "user_id = $userId";
const BY_DEVICE = "device_id IN (SELECT value FROM json_each($deviceIds))";

const OWN_MAP =
  "map_id IN (SELECT id FROM player_maps WHERE owner_user_id = $userId)";

const PSEUDONYM = "Pseudonymous id of the deleted user.";
const GAME_RECORD = "Game record that other players rely on.";

export const INVENTORY: readonly TableRule[] = [
  // --- main.db, in the transaction --------------------------------------
  {
    database: "main",
    table: "session_refresh_history",
    rows: "delete",
    phase: "tx",
    where: "session_id IN (SELECT id FROM sessions WHERE user_id = $userId)",
    reason: "Hashes and sealed answers of refresh tokens.",
  },
  {
    database: "main",
    table: "sessions",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "Sign-in state with IP prefix and user agent.",
  },
  {
    database: "main",
    table: "devices",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "Push tokens, locale and last seen time of the user's devices.",
  },
  {
    database: "main",
    table: "user_contacts",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "Email address.",
  },
  {
    database: "main",
    table: "passkeys",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "Sign-in credential.",
  },
  {
    database: "main",
    table: "oauth_identities",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason:
      "Apple and Google subject ids, the email they gave and the sealed Apple refresh token (revoked before the row goes).",
  },
  {
    database: "main",
    table: "verification_challenges",
    rows: "delete",
    phase: "tx",
    where:
      "contact_normalized IN (SELECT value FROM json_each($contactValues))" +
      " OR requester_device_id IN (SELECT value FROM json_each($deviceIds))",
    reason: "Holds the email address a code was sent to, and the device.",
  },
  {
    database: "main",
    table: "passkey_challenges",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "A passkey registration in progress for the user.",
  },
  {
    database: "main",
    table: "rate_events",
    rows: "retain",
    reason:
      "Counters of the sliding-window rate limits. They name no user: the subject is hashed.",
    columns: {
      ...keep("bucket", "The limit and a hash of its subject."),
      ...keep("at", "When the event happened. Purged with the window."),
    },
  },
  {
    database: "main",
    table: "social_nonces",
    rows: "retain",
    reason:
      "Single-use nonces of Apple and Google sign-in. Only a hash is stored, with no user.",
    columns: {
      ...keep("nonce_hash", "SHA-256 of a random nonce, unlinked to a user."),
      ...keep("expires_at", "Ten minutes after it was issued."),
      ...keep("consumed_at", "When the nonce was used."),
    },
  },
  {
    database: "main",
    table: "unlock_attempts",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "The user's unlock tries, with IP prefix.",
  },
  {
    database: "main",
    table: "unlock_issued",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "The user's unlock challenges and answers.",
  },
  {
    database: "main",
    table: "entitlements",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason: "What the user unlocked. The account is gone, so is the unlock.",
  },
  {
    database: "main",
    table: "intent_results",
    rows: "delete",
    phase: "tx",
    where: USER,
    reason:
      "Stored answers to the user's own requests, kept only to repeat them.",
  },
  {
    database: "main",
    table: "jobs",
    rows: "delete",
    phase: "tx",
    where:
      "kind = 'account.export' AND json_extract(payload, '$.userId') = $userId",
    // Other jobs name media or map objects by id and hold no personal data.
    // The deletion job's own payload holds the email address for the
    // confirmation. The runner removes that row when the job is done.
    reason: "Queued exports of the user. Other jobs carry no personal data.",
  },
  {
    database: "main",
    table: "admin_device_codes",
    rows: "delete",
    phase: "tx",
    where:
      "approved_by IN (SELECT id FROM admin_users WHERE user_id = $userId)",
    reason: "Codes the user approved. They hold hashes and no personal data.",
  },
  {
    database: "main",
    table: "admin_users",
    rows: "anonymise",
    where: USER,
    setTx: "disabled_at = COALESCE(disabled_at, $now), scopes_json = '[]'",
    reason: "admin_audit points at it, so the row stays but can no longer act.",
    columns: {
      ...keep("id, created_at", "Referenced by admin_audit."),
      ...keep("user_id", PSEUDONYM),
      ...scrub("disabled_at, scopes_json", "Set, so the admin is disabled."),
    },
  },
  {
    database: "main",
    table: "security_audit",
    rows: "anonymise",
    where: USER,
    setTx: "ip_prefix = NULL",
    reason: "Audit trail kept for a year (05 §13), without network details.",
    columns: {
      ...keep("id, at, kind", "What happened and when."),
      ...keep("user_id", PSEUDONYM),
      ...scrub("ip_prefix", "Network location of the user."),
      ...keep(
        "details_json",
        "Ids and reasons only. Details never hold addresses or secrets.",
      ),
    },
  },
  {
    database: "main",
    table: "users",
    rows: "anonymise",
    where: "id = $userId",
    setTx: "display_name = '', avatar_media_id = NULL, locale = 'en'," +
      " default_units = 'metric', notification_settings = NULL," +
      " created_at = $now, verified_at = NULL, deleted_at = $now",
    reason: "Tombstone. Its id is the pseudonym in game histories.",
    columns: {
      ...keep("id", PSEUDONYM),
      ...scrub("display_name", "Shown as the catalog's Deleted player."),
      ...scrub("avatar_media_id", "The avatar file is deleted."),
      ...scrub(
        "locale, default_units, notification_settings",
        "Settings of the person.",
      ),
      ...scrub(
        "created_at",
        "Set to the deletion time. Sign-up time is theirs.",
      ),
      ...scrub("verified_at", "Tells whether they had a verified email."),
      ...scrub("deleted_at", "Set to the deletion time. Marks the tombstone."),
    },
  },
  // --- main.db, in the job ----------------------------------------------
  {
    database: "main",
    table: "media_objects",
    rows: "anonymise",
    where: "owner_user_id = $userId",
    // The transaction marks the files deleted, so the API stops serving them
    // and the media worker skips them, and drops the hashes. The job removes
    // the objects, then clears the keys it needed to find them.
    setTx: "status = 'deleted', declared_sha256 = NULL," +
      " declared_thumb_sha256 = NULL",
    setJob: "bucket_key = NULL, multipart_upload_id = NULL," +
      " derived_keys_json = NULL",
    reason: "The files are deleted. The rows stay so feeds can show a gap.",
    columns: {
      ...keep("id, game_id, purpose, created_at", "Where the file was used."),
      ...keep("owner_user_id", PSEUDONYM),
      ...scrub("status", "Set to deleted."),
      ...scrub(
        "declared_sha256, declared_thumb_sha256",
        "Hash of the user's file.",
      ),
      ...keep(
        "mime, bytes, width, height, duration, part_size",
        "Size and type of a file that is gone. Says nothing about the person.",
      ),
      ...scrub(
        "bucket_key, multipart_upload_id, derived_keys_json",
        "Bucket keys.",
      ),
      ...keep(
        "committed_at, delete_after",
        "Times of the game that used the file.",
      ),
    },
  },
  {
    database: "main",
    table: "data_exports",
    rows: "delete",
    phase: "job",
    where: USER,
    reason: "The archive is deleted from the bucket, then the row.",
  },
  // --- ephemeral.db, in the job -----------------------------------------
  {
    database: "ephemeral",
    table: "location_samples",
    rows: "delete",
    phase: "job",
    where: USER,
    reason: "Location of the user.",
  },
  {
    database: "ephemeral",
    table: "location_latest",
    rows: "delete",
    phase: "job",
    where: USER,
    reason: "Location of the user.",
  },
  {
    database: "ephemeral",
    table: "push_outbox",
    rows: "delete",
    phase: "job",
    where: BY_DEVICE,
    reason:
      "Notifications for the user's devices. Finished rows are pruned a day after their last retry time.",
  },
  {
    database: "ephemeral",
    table: "idempotency_keys",
    rows: "delete",
    phase: "job",
    where: "scope = $userId",
    reason:
      "Stored answers to the user's own requests, kept 24 hours to repeat them.",
  },
  {
    database: "ephemeral",
    table: "email_outbox",
    rows: "delete",
    phase: "job",
    where: "to_contact_id IN (SELECT value FROM json_each($contactIds))",
    reason: "Emails to the user's addresses.",
  },
  // --- kept as they are -------------------------------------------------
  {
    database: "main",
    table: "rooms",
    rows: "retain",
    reason: "Other players are in these rooms.",
    columns: {
      ...keep(
        "id, map_version_id, time_zone, settings_json, status, created_at",
        GAME_RECORD,
      ),
      ...keep("name", "A room name is written for the group."),
      // A lobby is handed to another member when its owner leaves (`leaveLobbies`).
      ...keep("owner_user_id", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "teams",
    rows: "retain",
    reason: "Team names are written for the group.",
    columns: keep("id, room_id, name, color, order_hint", GAME_RECORD),
  },
  {
    database: "main",
    table: "room_members",
    rows: "retain",
    reason: "Shows who played with whom, as pseudonyms.",
    columns: {
      ...keep("room_id, team_id, role, joined_at, left_at", GAME_RECORD),
      ...keep("user_id", PSEUDONYM),
      ...keep(
        "membership_id",
        "The pseudonym of the member in the event log. It is not the user id.",
      ),
      ...keep("ready_at", "When the member said they were ready."),
      ...keep(
        "report_json",
        "Permission states, app version and pack flags for the readiness rows. Nothing that identifies the person.",
      ),
      ...keep(
        "tracker_override",
        "The host accepted an external tracker for the member.",
      ),
    },
  },
  {
    database: "main",
    table: "invites",
    rows: "retain",
    reason: "A hash of a random token and counters. No personal data.",
    columns: {
      ...keep(
        "id, room_id, token_hash, expires_at, max_uses, uses, revoked_at",
        "Expiring invite of a room.",
      ),
      ...keep(
        "code_hash",
        "A keyed hash of the join code. The code itself is not stored.",
      ),
      ...keep("created_at", "When the invite was made."),
      // `leaveLobbies` revokes the invites of a user who leaves a room.
      ...keep("created_by", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "games",
    rows: "retain",
    reason: "Other players' history.",
    columns: {
      ...keep(
        "id, rules_version, geo_engine_version, content_version, seed_commitment, seed, started_at, ended_at, last_snapshot_seq",
        GAME_RECORD,
      ),
      ...keep(
        "config_json, hiding_order_json",
        "The room facts and hiding order frozen at start, public once the game has started.",
      ),
    },
  },
  {
    database: "main",
    table: "game_events",
    rows: "retain",
    reason: "Append-only log. The actor is the pseudonym. Chat text stays.",
    columns: {
      ...keep(
        "game_id, seq, type, schema_version, at, received_at, request_id, payload_json",
        "Other players rely on chat and moves (coordinator decision).",
      ),
      ...keep("actor_user_id", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "game_snapshots",
    rows: "retain",
    reason: "State of a game, with membership ids only.",
    columns: keep("game_id, seq, schema_version, state_json", GAME_RECORD),
  },
  {
    database: "main",
    table: "game_stream_events",
    rows: "retain",
    reason: "What each viewer class saw, with membership ids only.",
    columns: keep(
      "game_id, viewer_class, seq, source_seq, type, payload_json",
      GAME_RECORD,
    ),
  },
  {
    database: "main",
    table: "game_annotations",
    rows: "retain",
    reason: "The seekers' shared map notes of a run, with membership ids only.",
    columns: {
      ...keep(
        "game_id, id, run_id, kind, shape_json, created_at, edited_at, deleted_at, rev",
        "Drawn by the seekers together. Other players rely on them, like chat.",
      ),
      ...keep("created_by, updated_by", "Membership ids: " + PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "schedule_index",
    rows: "retain",
    reason: "Timers of a game.",
    columns: keep("id, game_id, kind, at_instant, source_zoned", GAME_RECORD),
  },
  {
    database: "main",
    table: "geo_computations",
    rows: "retain",
    reason: "Append-only replay log. Game and map ids, no user id.",
    columns: keep(
      "id, game_id, kind, subject, at, map_version_id, geo_algo_version, geo_engine_version, inputs_json, outputs_json",
      "Needed to check answers later. Not linked to a person once the user is a tombstone.",
    ),
  },
  {
    database: "main",
    table: "map_draft_ops",
    rows: "delete",
    phase: "tx",
    where: OWN_MAP + " OR actor_user_id = $userId",
    reason: "Undo history of the user's drafts: the edits they made.",
  },
  {
    database: "main",
    table: "map_drafts",
    rows: "delete",
    phase: "tx",
    where: OWN_MAP + " OR lock_user_id = $userId",
    reason: "Unpublished working copy of the user's maps and its edit lock.",
  },
  {
    database: "main",
    table: "map_builds",
    rows: "delete",
    phase: "tx",
    where: OWN_MAP + " OR requested_by = $userId",
    reason: "Build requests of the user's drafts. Published inputs are kept.",
  },
  {
    database: "main",
    table: "map_blob_gc",
    rows: "retain",
    reason: "Bucket paths of map versions that are gone. No user id.",
    columns: keep(
      "prefix, version_id, due_at",
      "Queue for deleting map files from the bucket. Not linked to a person.",
    ),
  },
  {
    database: "main",
    table: "map_sandboxes",
    rows: "retain",
    reason: "Marks a room as a sandbox. The room itself is retained.",
    columns: {
      ...keep(
        "room_id, map_id, created_at, expires_at",
        "Sandbox room of a map, deleted after seven days.",
      ),
      ...keep("owner_user_id", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "player_maps",
    rows: "retain",
    reason: "Games on these maps rely on them.",
    columns: {
      ...keep(
        "id, title, description, visibility, recommended_size, created_at, updated_at, deleted_at",
        GAME_RECORD,
      ),
      ...keep(
        "forked_from_version_id",
        "Provenance of a fork. Names a version, not a person.",
      ),
      ...keep("owner_user_id", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "player_map_versions",
    rows: "retain",
    reason: "Games pin a map version.",
    columns: {
      ...keep(
        "id, map_id, version, definition_json, status, artifact_manifest_json, geo_index_key, source_snapshot_json, built_at, lifecycle, changelog, published_at, deprecated_at, expires_at, previous_version_id, manifest_path, manifest_sha256, summary_json, facts_json, diff_json",
        GAME_RECORD,
      ),
      ...keep("published_by", PSEUDONYM),
    },
  },
  {
    database: "main",
    table: "products",
    rows: "retain",
    reason: "Catalog.",
    columns: keep("id", "Catalog row, not about a person."),
  },
  {
    database: "main",
    table: "editions",
    rows: "retain",
    reason: "Catalog.",
    columns: keep(
      "id, product_id, language, print_run_label, isbn, cover_media_ref, line_rules_json, active, min_active_entries",
      "Catalog row, not about a person.",
    ),
  },
  {
    database: "main",
    table: "unlock_imports",
    rows: "retain",
    reason: "Admin import log.",
    columns: keep(
      "id, edition_id, imported_by, at, rows_added, rows_changed, rows_retired, report_json",
      "About the import by an admin, not about players.",
    ),
  },
  {
    database: "main",
    table: "unlock_bank",
    rows: "retain",
    reason: "Hashed answers of the printed books.",
    columns: keep(
      "id, edition_id, component, page, line, word_index, answer_hmac, alt_answer_hmacs_json, normalization_profile, profile_version, pepper_kid, source_row_hash, import_id, active, retired_reason",
      "Book content, not about a person.",
    ),
  },
  {
    database: "main",
    table: "app_bundles",
    rows: "retain",
    reason: "Release rows of the live-update bundles.",
    columns: keep(
      "bundle_id, sha256, signature, bridge_major, min_bridge_minor, min_build, min_server_api, tag, commit_sha, created_at",
      "Not about a person.",
    ),
  },
  {
    database: "main",
    table: "bundle_channels",
    rows: "retain",
    reason: "App update channels.",
    columns: keep(
      "channel, bundle_id, rollout_percent, added_at, frozen_at, frozen_reason",
      "Not about a person.",
    ),
  },
  {
    database: "main",
    table: "admin_audit",
    rows: "retain",
    reason: "Audit of admin actions, kept two years, then deleted.",
    columns: {
      ...keep("id, at, kind, details_json", "What an admin did."),
      ...keep("admin_user_id", "Points at the disabled admin row."),
      ...keep("principal", "Says whether an admin or a CI run acted."),
    },
  },
  {
    database: "main",
    table: "ci_tokens",
    rows: "retain",
    reason:
      "Credentials of CI runs. They name a repository, workflow and run, never a person.",
    columns: keep(
      "id, secret_hash, jti, scope, repository, workflow, environment, ref, run_id, issued_at, expires_at",
      "Not about a person.",
    ),
  },
  {
    database: "ephemeral",
    table: "client_errors",
    rows: "retain",
    reason:
      "One row per error fingerprint, scrubbed of user data before it is stored, with no user id. Purged 30 days after the last report.",
    columns: {
      ...keep(
        "fingerprint, kind, name, message, first_seen, last_seen, count, releases_json, symbolication",
        "Describes the error, not the person. The message and the stack are scrubbed at ingest.",
      ),
      ...keep(
        "sample_report_json, resolved_stack_json",
        "A scrubbed sample report and its resolved stack.",
      ),
    },
  },
  {
    database: "ephemeral",
    table: "bundle_health",
    rows: "retain",
    reason:
      "Release health of a live-update bundle: when its first new error fingerprint was seen and how many reports followed. Counts only, no user id.",
    columns: keep("bundle_id, first_at, first_window", "Not about a person."),
  },
  {
    database: "ephemeral",
    table: "bundle_health_fingerprints",
    rows: "retain",
    reason:
      "The error fingerprints that were new while a bundle ran. No user id.",
    columns: keep("bundle_id, fingerprint", "Not about a person."),
  },
  {
    database: "ephemeral",
    table: "bundle_health_events",
    rows: "retain",
    reason:
      "Reports of new error fingerprints per bundle and second, kept two hours. No user id.",
    columns: keep("bundle_id, fingerprint, at, count", "Not about a person."),
  },
  {
    database: "ephemeral",
    table: "bundle_health_sessions",
    rows: "retain",
    reason:
      "How many app starts a bundle had per second, kept two hours. No device or user id.",
    columns: keep("bundle_id, at, count", "Not about a person."),
  },
  {
    database: "ephemeral",
    table: "heartbeat",
    rows: "retain",
    reason: "One row for the server.",
    columns: keep("id, at", "Not about a person."),
  },
];

/** Rules for one database and phase, in the order they must run. */
export function rulesFor(
  database: "main" | "ephemeral",
  phase: "tx" | "job",
): TableRule[] {
  return INVENTORY.filter((rule) => {
    if (rule.database !== database) return false;
    if (rule.rows === "delete") return rule.phase === phase;
    if (rule.rows === "anonymise") {
      return phase === "tx"
        ? rule.setTx !== undefined
        : rule.setJob !== undefined;
    }
    return false;
  });
}

/** The SQL a rule runs in a phase, or `undefined` when it does nothing there. */
export function ruleSql(
  rule: TableRule,
  phase: "tx" | "job",
): string | undefined {
  if (rule.rows === "delete") {
    return rule.phase === phase
      ? `DELETE FROM ${rule.table} WHERE ${rule.where}`
      : undefined;
  }
  if (rule.rows === "anonymise") {
    const set = phase === "tx" ? rule.setTx : rule.setJob;
    return set === undefined
      ? undefined
      : `UPDATE ${rule.table} SET ${set} WHERE ${rule.where}`;
  }
  return undefined;
}

/** The `$name` parameters a piece of SQL uses. */
export function paramsIn(sql: string): RuleParam[] {
  return [
    ...new Set([...sql.matchAll(/\$(\w+)/g)].map((m) => m[1]!)),
  ] as RuleParam[];
}
