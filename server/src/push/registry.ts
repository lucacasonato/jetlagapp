// The token registry (05 §7.2, §3.3): push tokens live on `devices` rows in
// main.db. A device registers on every app start, so the token and the locale
// stay fresh. A dead token is cleared when a provider says so.
//
// TODO(SRV-03): `PUT /v1/me/devices/{deviceId}/push` calls `registerPush`
// once the API contract helpers exist.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { PushPlatform, PushTarget } from "../drivers/push.ts";
import { base64urlDecode } from "../drivers/push-crypto.ts";
import { instantToDb } from "../db/time.ts";

const base64urlBytes = (length: number) =>
  z.string().refine((text) => {
    try {
      return /^[A-Za-z0-9_-]+$/.test(text) &&
        base64urlDecode(text).length === length;
    } catch {
      return false;
    }
  }, `must be ${length} bytes, base64url`);

const nativeToken = z.string().min(8).max(4096).regex(/^\S+$/);

/** What a client sends to register (or refresh) push for one device. */
const registrationSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("apns"),
    token: nativeToken,
    environment: z.enum(["sandbox", "production"]),
    bundleId: z.string().min(1).max(200),
    timeSensitiveEnabled: z.boolean().default(false),
    locale: z.string().min(2).max(35).optional(),
  }),
  z.object({
    provider: z.literal("fcm"),
    token: nativeToken,
    bundleId: z.string().min(1).max(200),
    locale: z.string().min(2).max(35).optional(),
  }),
  z.object({
    provider: z.literal("webpush"),
    endpoint: z.url({ protocol: /^https$/ }).max(2048),
    keys: z.object({
      p256dh: base64urlBytes(65),
      auth: base64urlBytes(16),
    }),
    locale: z.string().min(2).max(35).optional(),
  }),
]);

export type PushRegistration =
  | {
    provider: "apns";
    token: string;
    environment: "sandbox" | "production";
    bundleId: string;
    timeSensitiveEnabled?: boolean;
    locale?: string;
  }
  | { provider: "fcm"; token: string; bundleId: string; locale?: string }
  | {
    provider: "webpush";
    endpoint: string;
    keys: { p256dh: string; auth: string };
    locale?: string;
  };

const PLATFORM_OF: Record<string, PushPlatform> = {
  apns: "ios",
  fcm: "android",
  webpush: "web",
};

export class PushRegistrationError extends Error {
  readonly code = "push.invalid_registration";
  constructor(message: string) {
    super(message);
    this.name = "PushRegistrationError";
  }
}

/**
 * Stores the push token of a device. Returns `false` if the user has no such
 * device. Throws `PushRegistrationError` if the registration is invalid or
 * doesn't fit the device's platform. A token that was on another device (the
 * same phone after a sign-out and a new sign-in) moves to this one.
 */
export function registerPush(
  db: DatabaseSync,
  input: {
    userId: string;
    deviceId: string;
    registration: PushRegistration;
    now: Temporal.Instant;
  },
): boolean {
  const parsed = registrationSchema.safeParse(input.registration);
  if (!parsed.success) {
    throw new PushRegistrationError(
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }
  const reg = parsed.data;
  const device = db.prepare(
    "SELECT platform FROM devices WHERE id = ? AND user_id = ?",
  ).get(input.deviceId, input.userId) as { platform: string } | undefined;
  if (device === undefined) return false;
  if (PLATFORM_OF[reg.provider] !== device.platform) {
    throw new PushRegistrationError(
      `${reg.provider} does not fit a ${device.platform} device`,
    );
  }
  const token = reg.provider === "webpush" ? null : reg.token;
  const endpoint = reg.provider === "webpush" ? reg.endpoint : null;

  // The unique identity of a registration is the token or the endpoint.
  db.prepare(
    `UPDATE devices SET push_provider = NULL, push_token = NULL, push_env = NULL,
       web_push_endpoint = NULL, web_push_keys = NULL
     WHERE id <> ? AND (push_token = ? OR web_push_endpoint = ?)`,
  ).run(input.deviceId, token, endpoint);

  db.prepare(
    `UPDATE devices SET
       push_provider = ?, push_token = ?, push_env = ?,
       web_push_endpoint = ?, web_push_keys = ?,
       bundle_id = COALESCE(?, bundle_id),
       locale = COALESCE(?, locale),
       time_sensitive_enabled = COALESCE(?, time_sensitive_enabled),
       last_seen_at = ?
     WHERE id = ?`,
  ).run(
    reg.provider,
    token,
    reg.provider === "apns" ? reg.environment : null,
    endpoint,
    reg.provider === "webpush" ? JSON.stringify(reg.keys) : null,
    reg.provider === "webpush" ? null : reg.bundleId,
    reg.locale ?? null,
    reg.provider === "apns" ? Number(reg.timeSensitiveEnabled) : null,
    instantToDb(input.now),
    input.deviceId,
  );
  return true;
}

/** Forgets the push token of a device (sign-out, or a provider said it is dead). */
export function clearPush(db: DatabaseSync, deviceId: string): void {
  db.prepare(
    `UPDATE devices SET push_provider = NULL, push_token = NULL, push_env = NULL,
       web_push_endpoint = NULL, web_push_keys = NULL
     WHERE id = ?`,
  ).run(deviceId);
}

/** A device a push can go to. */
export interface PushDevice {
  deviceId: string;
  userId: string;
  platform: PushPlatform;
  /** Device locale, then the user's. */
  locales: readonly string[];
  timeSensitiveEnabled: boolean;
  target: PushTarget;
}

interface DeviceRow {
  id: string;
  user_id: string;
  platform: PushPlatform;
  bundle_id: string | null;
  locale: string | null;
  user_locale: string;
  push_token: string | null;
  push_env: "sandbox" | "production" | null;
  web_push_endpoint: string | null;
  web_push_keys: string | null;
  time_sensitive_enabled: number;
}

const DEVICE_SELECT = `
  SELECT d.id, d.user_id, d.platform, d.bundle_id, d.locale, u.locale AS user_locale,
         d.push_token, d.push_env, d.web_push_endpoint, d.web_push_keys,
         d.time_sensitive_enabled
  FROM devices d JOIN users u ON u.id = d.user_id
  WHERE u.deleted_at IS NULL
    AND (d.push_token IS NOT NULL OR d.web_push_endpoint IS NOT NULL)`;

function toDevice(row: DeviceRow): PushDevice | undefined {
  const locales = row.locale === null || row.locale === row.user_locale
    ? [row.user_locale]
    : [row.locale, row.user_locale];
  const base = {
    deviceId: row.id,
    userId: row.user_id,
    platform: row.platform,
    locales,
    timeSensitiveEnabled: row.time_sensitive_enabled === 1,
  };
  if (row.platform === "web") {
    if (row.web_push_endpoint === null || row.web_push_keys === null) {
      return undefined;
    }
    const keys = registrationSchema.safeParse({
      provider: "webpush",
      endpoint: row.web_push_endpoint,
      keys: JSON.parse(row.web_push_keys),
    });
    if (!keys.success || keys.data.provider !== "webpush") return undefined;
    return {
      ...base,
      target: {
        platform: "web",
        token: row.web_push_endpoint,
        webPush: keys.data.keys,
      },
    };
  }
  if (row.push_token === null) return undefined;
  return {
    ...base,
    target: {
      platform: row.platform,
      token: row.push_token,
      ...(row.bundle_id === null ? {} : { bundleId: row.bundle_id }),
      ...(row.push_env === null ? {} : { environment: row.push_env }),
    },
  };
}

/** Every device of a user that has a push token. */
export function devicesOf(db: DatabaseSync, userId: string): PushDevice[] {
  const rows = db.prepare(`${DEVICE_SELECT} AND d.user_id = ? ORDER BY d.id`)
    .all(userId) as unknown as DeviceRow[];
  return rows.flatMap((row) => toDevice(row) ?? []);
}

/** One device with a push token, or `undefined`. */
export function deviceById(
  db: DatabaseSync,
  deviceId: string,
): PushDevice | undefined {
  const row = db.prepare(`${DEVICE_SELECT} AND d.id = ?`).get(deviceId) as
    | DeviceRow
    | undefined;
  return row === undefined ? undefined : toDevice(row);
}
