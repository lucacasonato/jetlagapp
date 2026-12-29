// Data export (05 §5.6): a zip with the user's profile, rooms, games and own
// media. The `account.export` job writes it to a temporary file, uploads it to
// the bucket with a presigned PUT, and keeps it for a week. The download link
// is made when the user asks for the status, so it is short-lived.
//
// What the archive holds:
// - `profile.json`: account, contacts, sign-in methods (no secrets), devices
//   (no push tokens), sessions (no token hashes), unlocks, security log.
// - `maps.json`: the user's maps with their versions.
// - `rooms.json`: rooms the user owns or joined, with teams and own membership.
// - `games/<id>.json`: the game, the user's own events (including chat) and,
//   once room roles exist, the streams the user was allowed to see.
// - `locations.json`: location samples still held (72 h after a game at most).
// - `media/index.json` and `media/<id>.<ext>`: the user's files.
import type { DatabaseSync } from "node:sqlite";
import { MULTIPART_PART_SIZE } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import type { Mailer } from "../drivers/mailer.ts";
import type { ObjectStorage } from "../drivers/s3.ts";
import { enqueueJob, type Job } from "../jobs/runner.ts";
import type { Logger } from "../log.ts";
import { StreamStore } from "../realtime/streams.ts";
import { sendAccountMail } from "./account-mail.ts";
import { AccountDataError } from "./deletion.ts";
import { ZipWriter } from "./zip.ts";

export const EXPORT_JOB = "account.export";
export const EXPORT_EXPIRE_JOB = "account.export_expire";

/** How long the archive stays in the bucket (05 §5.6). */
export const EXPORT_RETENTION = Temporal.Duration.from({ hours: 168 });
/** How long a download link works. */
export const DOWNLOAD_EXPIRY = Temporal.Duration.from({ minutes: 15 });
const UPLOAD_EXPIRY = Temporal.Duration.from({ hours: 2 });
const MEDIA_EXPIRY = Temporal.Duration.from({ minutes: 30 });

/** After this many failed runs the export is marked failed. */
const MAX_ATTEMPTS = 6;

export interface ExportDeps {
  main: DatabaseSync;
  ephemeral: DatabaseSync;
  clock: Clock;
  mailer: Mailer;
  storage?: ObjectStorage | undefined;
  logger?: Logger | undefined;
  /** For the presigned URLs. Tests and the local stack pass one that trusts their CA. */
  fetch?: typeof fetch;
  /** Size of the parts of a large upload. Defaults to the media part size. */
  partSize?: number;
  /** Where the archive is built. Must be writable and on a disk with room. */
  tempDir: string;
  /**
   * The viewer streams a user could see in a game (`exportViewerStreams`).
   * Without it the archive has the user's own events and no streams.
   */
  viewerStreams?: (userId: string, gameId: string) => readonly string[];
}

type Row = Record<string, unknown>;

function all(
  db: DatabaseSync,
  sql: string,
  ...params: (string | number)[]
): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

/** Parses a JSON column. The column is checked with `json_valid`. */
function json(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : null;
}

const flag = (value: unknown) => value === 1;

/** Everything except media files, as `[path, document]`. */
export function collectExport(
  deps: Pick<ExportDeps, "main" | "ephemeral" | "viewerStreams">,
  userId: string,
  exportedAt: Temporal.Instant,
): Map<string, unknown> {
  const { main, ephemeral } = deps;
  const floors = new StreamStore(main);
  const docs = new Map<string, unknown>();

  const user = all(main, "SELECT * FROM users WHERE id = ?", userId)[0]!;
  docs.set("profile.json", {
    exportedAt: instantToDb(exportedAt),
    account: {
      userId,
      displayName: user.display_name,
      avatarMediaId: user.avatar_media_id,
      locale: user.locale,
      defaultUnits: user.default_units,
      notificationSettings: json(user.notification_settings),
      createdAt: user.created_at,
      verifiedAt: user.verified_at,
    },
    contacts: all(
      main,
      "SELECT * FROM user_contacts WHERE user_id = ? ORDER BY id",
      userId,
    ).map((c) => ({
      kind: c.kind,
      value: c.value_normalized,
      verifiedAt: c.verified_at,
      primary: flag(c.is_primary),
    })),
    signInMethods: {
      providers: all(
        main,
        "SELECT * FROM oauth_identities WHERE user_id = ? ORDER BY id",
        userId,
      ).map((o) => ({
        provider: o.provider,
        subject: o.subject,
        email: o.email_at_link,
        emailVerified: flag(o.email_verified),
        privateRelay: flag(o.is_private_relay),
      })),
      passkeys: all(
        main,
        "SELECT * FROM passkeys WHERE user_id = ? ORDER BY id",
        userId,
      ).map((p) => ({
        name: p.name,
        createdAt: p.created_at,
        lastUsedAt: p.last_used_at,
        transports: p.transports,
        backupEligible: flag(p.backup_eligible),
        backupState: flag(p.backup_state),
      })),
    },
    devices: all(
      main,
      "SELECT * FROM devices WHERE user_id = ? ORDER BY id",
      userId,
    ).map((d) => ({
      deviceId: d.id,
      platform: d.platform,
      nativeBuild: d.native_build,
      bridgeVersion: d.bridge_version,
      bundleId: d.bundle_id,
      locale: d.locale,
      pushRegistered: d.push_token !== null || d.web_push_endpoint !== null,
      timeSensitiveEnabled: flag(d.time_sensitive_enabled),
      lastSeenAt: d.last_seen_at,
    })),
    sessions: all(
      main,
      "SELECT * FROM sessions WHERE user_id = ? ORDER BY created_at, id",
      userId,
    ).map((s) => ({
      sessionId: s.id,
      deviceId: s.device_id,
      createdAt: s.created_at,
      lastUsedAt: s.last_used_at,
      expiresAt: s.expires_at,
      revokedAt: s.revoked_at,
      ipPrefix: s.ip_prefix,
      userAgent: s.user_agent_summary,
    })),
    entitlements: all(
      main,
      "SELECT * FROM entitlements WHERE user_id = ? ORDER BY product_id",
      userId,
    ).map((e) => ({
      productId: e.product_id,
      source: e.source,
      grantedAt: e.granted_at,
      revokedAt: e.revoked_at,
    })),
    unlock: {
      challenges: all(
        main,
        "SELECT * FROM unlock_issued WHERE user_id = ? ORDER BY issued_at, id",
        userId,
      ).map((u) => ({
        issuedAt: u.issued_at,
        expiresAt: u.expires_at,
        answeredAt: u.answered_at,
        result: u.result,
      })),
      attempts: all(
        main,
        "SELECT * FROM unlock_attempts WHERE user_id = ? ORDER BY at, id",
        userId,
      ).map((u) => ({ at: u.at, ok: flag(u.ok), ipPrefix: u.ip_prefix })),
    },
    securityLog: all(
      main,
      "SELECT * FROM security_audit WHERE user_id = ? ORDER BY at, id",
      userId,
    ).map((a) => ({
      at: a.at,
      kind: a.kind,
      ipPrefix: a.ip_prefix,
      details: json(a.details_json),
    })),
  });

  docs.set("maps.json", {
    maps: all(
      main,
      "SELECT * FROM player_maps WHERE owner_user_id = ? ORDER BY id",
      userId,
    ).map((m) => ({
      mapId: m.id,
      title: m.title,
      visibility: m.visibility,
      recommendedSize: m.recommended_size,
      createdAt: m.created_at,
      versions: all(
        main,
        "SELECT * FROM player_map_versions WHERE map_id = ? ORDER BY version",
        m.id as string,
      ).map((v) => ({
        version: v.version,
        status: v.status,
        builtAt: v.built_at,
        definition: json(v.definition_json),
      })),
    })),
  });

  const rooms = all(
    main,
    `SELECT * FROM rooms WHERE owner_user_id = ?1
       OR id IN (SELECT room_id FROM room_members WHERE user_id = ?1)
     ORDER BY created_at, id`,
    userId,
  );
  docs.set("rooms.json", {
    rooms: rooms.map((r) => ({
      roomId: r.id,
      owner: r.owner_user_id === userId,
      timeZone: r.time_zone,
      status: r.status,
      createdAt: r.created_at,
      settings: json(r.settings_json),
      teams: all(
        main,
        "SELECT * FROM teams WHERE room_id = ? ORDER BY order_hint, id",
        r.id as string,
      ).map((t) => ({ teamId: t.id, name: t.name, color: t.color })),
      membership: all(
        main,
        "SELECT * FROM room_members WHERE room_id = ? AND user_id = ?",
        r.id as string,
        userId,
      ).map((m) => ({
        teamId: m.team_id,
        role: m.role,
        joinedAt: m.joined_at,
        leftAt: m.left_at,
      })),
    })),
  });

  for (const room of rooms) {
    const game = all(
      main,
      "SELECT * FROM games WHERE id = ?",
      room.id as string,
    )[0];
    if (game === undefined) continue;
    const gameId = game.id as string;
    // The seed stays out: it is sealed until the game ends.
    docs.set(`games/${gameId}.json`, {
      gameId,
      startedAt: game.started_at,
      endedAt: game.ended_at,
      rulesVersion: game.rules_version,
      yourEvents: all(
        main,
        `SELECT * FROM game_events WHERE game_id = ? AND actor_user_id = ?
         ORDER BY seq`,
        gameId,
        userId,
      ).map((e) => ({
        seq: e.seq,
        type: e.type,
        at: e.at,
        receivedAt: e.received_at,
        payload: json(e.payload_json),
      })),
      streams: Object.fromEntries(
        (deps.viewerStreams?.(userId, gameId) ?? []).map((viewerClass) => [
          viewerClass,
          // The hider stream is read from the start of the current hider
          // epoch only, as in the catch-up pages.
          all(
            main,
            `SELECT * FROM game_stream_events
             WHERE game_id = ? AND viewer_class = ? AND seq > ? ORDER BY seq`,
            gameId,
            viewerClass,
            floors.floor(gameId, viewerClass),
          ).map((e) => ({
            seq: e.seq,
            type: e.type,
            payload: json(e.payload_json),
          })),
        ]),
      ),
    });
  }

  const location = (r: Row) => ({
    gameId: r.game_id,
    capturedAt: r.captured_at,
    receivedAt: r.received_at,
    lat: r.lat,
    lng: r.lng,
    accuracyMeters: r.acc_m,
    speed: r.speed,
    heading: r.heading,
    altitude: r.alt,
    altitudeAccuracy: r.alt_acc,
    source: r.source,
  });
  docs.set("locations.json", {
    samples: all(
      ephemeral,
      "SELECT * FROM location_samples WHERE user_id = ? ORDER BY game_id, captured_at",
      userId,
    ).map(location),
    latest: all(
      ephemeral,
      "SELECT * FROM location_latest WHERE user_id = ? ORDER BY game_id",
      userId,
    ).map(location),
  });
  return docs;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/webm": "weba",
  "audio/x-m4a": "m4a",
};

interface ExportRow {
  id: string;
  user_id: string;
  status: string;
  bucket_key: string | null;
}

/** Handler of the `account.export` job. */
export async function runExportJob(deps: ExportDeps, job: Job): Promise<void> {
  const { exportId, userId } = job.payload as {
    exportId: string;
    userId: string;
  };
  const { main } = deps;
  const row = main.prepare("SELECT * FROM data_exports WHERE id = ?").get(
    exportId,
  ) as ExportRow | undefined;
  // Deleted with the account, or done by an earlier run.
  if (row === undefined || row.status !== "pending") return;
  const user = main.prepare("SELECT locale, deleted_at FROM users WHERE id = ?")
    .get(userId) as { locale: string; deleted_at: string | null } | undefined;
  if (user === undefined || user.deleted_at !== null) return;
  if (deps.storage === undefined) {
    throw new AccountDataError("storage_unavailable");
  }

  const key = `exports/${exportId}.zip`;
  let bytes: number;
  try {
    bytes = await buildAndUpload(deps, deps.storage, userId, key);
  } catch (error) {
    if (job.attempt < MAX_ATTEMPTS) throw error;
    main.prepare(
      "UPDATE data_exports SET status = 'failed' WHERE id = ? AND status = 'pending'",
    ).run(exportId);
    deps.logger?.error("account.export_failed", {
      userId,
      exportId,
      errorName: error instanceof Error ? error.name : "Error",
      errorCode: (error as { code?: string } | null)?.code,
    });
    return;
  }

  const readyAt = deps.clock.now();
  const expiresAt = readyAt.add(EXPORT_RETENTION);
  const changed = main.prepare(
    `UPDATE data_exports SET status = 'ready', ready_at = ?, expires_at = ?,
       bucket_key = ?, bytes = ? WHERE id = ? AND status = 'pending'`,
  ).run(instantToDb(readyAt), instantToDb(expiresAt), key, bytes, exportId)
    .changes;
  if (changed === 0) {
    // The account was deleted while the archive was built.
    await deps.storage.delete(key);
    return;
  }
  enqueueJob(main, {
    kind: EXPORT_EXPIRE_JOB,
    payload: { exportId },
    runAt: expiresAt,
  });
  deps.logger?.info("account.export_ready", { userId, exportId, bytes });

  const email = main.prepare(
    `SELECT value_normalized FROM user_contacts
     WHERE user_id = ? AND kind = 'email' AND verified_at IS NOT NULL
     ORDER BY is_primary DESC, id LIMIT 1`,
  ).get(userId) as { value_normalized: string } | undefined;
  if (email !== undefined) {
    try {
      await sendAccountMail(
        deps.mailer,
        "exportReady",
        email.value_normalized,
        user.locale,
      );
    } catch (error) {
      // The archive is ready and shows in the app. The email is a courtesy.
      deps.logger?.warn("account.mail_failed", {
        template: "exportReady",
        errorName: error instanceof Error ? error.name : "Error",
      });
    }
  }
}

/** Handler of the `account.export_expire` job. */
export async function runExpireJob(deps: ExportDeps, job: Job): Promise<void> {
  const { exportId } = job.payload as { exportId: string };
  const row = deps.main.prepare("SELECT * FROM data_exports WHERE id = ?").get(
    exportId,
  ) as ExportRow | undefined;
  if (row === undefined || row.status !== "ready") return;
  if (row.bucket_key !== null) {
    if (deps.storage === undefined) {
      throw new AccountDataError("storage_unavailable");
    }
    await deps.storage.delete(row.bucket_key);
  }
  deps.main.prepare(
    "UPDATE data_exports SET status = 'expired', bucket_key = NULL WHERE id = ?",
  ).run(exportId);
}

class TransferError extends Error {
  readonly code: string;
  constructor(operation: string, readonly status: number) {
    super(`${operation} failed`);
    this.name = "TransferError";
    this.code = `export.${operation}_failed`;
  }
}

async function buildAndUpload(
  deps: ExportDeps,
  storage: ObjectStorage,
  userId: string,
  key: string,
): Promise<number> {
  const http = deps.fetch ?? fetch;
  await Deno.mkdir(deps.tempDir, { recursive: true });
  const path = await Deno.makeTempFile({
    dir: deps.tempDir,
    prefix: "export-",
    suffix: ".zip",
  });
  try {
    const now = deps.clock.now();
    const file = await Deno.open(path, { write: true, truncate: true });
    let size: number;
    const writer = file.writable.getWriter();
    try {
      const zip = new ZipWriter(writer, now);
      const encoder = new TextEncoder();
      const docs = collectExport(deps, userId, now);
      for (const [name, doc] of docs) {
        await zip.addBytes(
          name,
          encoder.encode(JSON.stringify(doc, null, 2) + "\n"),
        );
      }

      const media = deps.main.prepare(
        `SELECT * FROM media_objects
         WHERE owner_user_id = ? AND status IN ('uploaded', 'processing', 'ready')
         ORDER BY created_at, id`,
      ).all(userId) as Row[];
      const index: unknown[] = [];
      for (const m of media) {
        const id = m.id as string;
        const derived = m.derived_keys_json === null
          ? null
          : (JSON.parse(m.derived_keys_json as string) as Record<
            string,
            string
          >);
        const source = derived?.main ?? (m.bucket_key as string | null);
        const entry = {
          mediaId: id,
          purpose: m.purpose,
          gameId: m.game_id,
          mime: m.mime,
          createdAt: m.created_at,
          file: null as string | null,
        };
        if (source !== null && source !== undefined) {
          const url = await storage.presignGet(source, {
            expires: MEDIA_EXPIRY,
          });
          const response = await http(url.url);
          if (response.status === 404) {
            await response.body?.cancel();
          } else if (!response.ok || response.body === null) {
            await response.body?.cancel();
            throw new TransferError("download", response.status);
          } else {
            const extension = EXTENSIONS[m.mime as string];
            const name = `media/${id}${
              extension === undefined ? "" : `.${extension}`
            }`;
            await zip.addStream(name, response.body);
            entry.file = name;
          }
        }
        index.push(entry);
      }
      await zip.addBytes(
        "media/index.json",
        encoder.encode(JSON.stringify({ media: index }, null, 2) + "\n"),
      );
      size = await zip.finish();
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }

    await upload(deps, storage, path, size, key);
    return size;
  } finally {
    await Deno.remove(path).catch(() => {});
  }
}

/**
 * Sends the file to the bucket. A presigned PUT needs a body with a known
 * length (a stream is sent chunked, which S3 refuses), so a large archive goes
 * up in parts that are read from the file one at a time.
 */
async function upload(
  deps: ExportDeps,
  storage: ObjectStorage,
  path: string,
  size: number,
  key: string,
): Promise<void> {
  const http = deps.fetch ?? fetch;
  const partSize = deps.partSize ?? MULTIPART_PART_SIZE;
  const put = async (
    url: { url: string; headers: Record<string, string> },
    body: Uint8Array,
  ) => {
    const response = await http(url.url, {
      method: "PUT",
      headers: url.headers,
      body: body as BodyInit,
    });
    await response.body?.cancel();
    if (!response.ok) throw new TransferError("upload", response.status);
    return response.headers.get("etag") ?? "";
  };

  if (size <= partSize) {
    const url = await storage.presignPut(key, { expires: UPLOAD_EXPIRY });
    await put(url, await Deno.readFile(path));
    return;
  }
  const uploadId = await storage.createMultipartUpload(key);
  try {
    const file = await Deno.open(path, { read: true });
    const parts: { n: number; etag: string }[] = [];
    try {
      for (let n = 1; parts.length * partSize < size; n++) {
        const buffer = new Uint8Array(
          Math.min(partSize, size - parts.length * partSize),
        );
        for (let read = 0; read < buffer.length;) {
          const got = await file.read(buffer.subarray(read));
          if (got === null) throw new TransferError("upload", 0);
          read += got;
        }
        const url = await storage.presignPart(key, uploadId, n, {
          expires: UPLOAD_EXPIRY,
        });
        parts.push({ n, etag: await put(url, buffer) });
      }
    } finally {
      file.close();
    }
    await storage.completeMultipartUpload(key, uploadId, parts);
  } catch (error) {
    await storage.abortMultipartUpload(key, uploadId).catch(() => {});
    throw error;
  }
}
