// Wire schemas for accounts, sessions and devices (05 §4.2, §5.4, §5.6).
import { zInstant } from "@jetlag/time";
import { z } from "zod";

export const DISPLAY_NAME_MAX = 50;
export const LOCALE_MAX = 35;

/** Trimmed, 1 to 50 characters, no control characters. */
export const zDisplayName = z.string().trim().min(1).max(DISPLAY_NAME_MAX)
  .refine((s) => !/\p{Cc}/u.test(s), "must not contain control characters");

export const zLocale = z.string().min(2).max(LOCALE_MAX).refine((s) => {
  try {
    return Intl.getCanonicalLocales(s).length === 1;
  } catch {
    return false;
  }
}, "must be a BCP 47 language tag");

export const UNIT_SETS = ["metric", "imperial"] as const;
export const zUnitSet = z.enum(UNIT_SETS);
export type UnitSet = z.infer<typeof zUnitSet>;

export const PLATFORMS = ["web", "ios", "android"] as const;
export const zPlatform = z.enum(PLATFORMS);
export type Platform = z.infer<typeof zPlatform>;

/** A reference to a media object. Uploads are the media routes (SRV-07a). */
export const zMediaRef = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Tokens are opaque to clients. The cap only bounds what the server parses. */
export const zOpaqueToken = z.string().min(1).max(512);

/** Both tokens of a session. Shown once, never stored in clear text. */
export const zSession = z.object({
  userId: z.string(),
  deviceId: z.string(),
  accessToken: z.string(),
  accessExpiresAt: zInstant,
  /** `null` for web clients: the refresh token is in an HttpOnly cookie. */
  refreshToken: z.string().nullable(),
  refreshExpiresAt: zInstant,
});
export type Session = z.infer<typeof zSession>;

/** What a sign-in method answers: the session and what the client does next. */
export const zSignedIn = zSession.extend({
  /** This sign-in created the account. */
  isNewUser: z.boolean(),
  /** The user has a passkey. If not, the client offers to register one. */
  hasPasskey: z.boolean(),
});
export type SignedIn = z.infer<typeof zSignedIn>;

/** The id of an earlier sign-in on this install (`dev_` and 22 characters). */
export const zDeviceId = z.string().regex(/^dev_[A-Za-z0-9_-]{22}$/);

/** A nonce for one Apple or Google sign-in attempt (05 §5.3). */
export const zSocialNonce = z.object({
  /** Random. The provider gets its SHA-256 as lower-case hex. */
  nonce: z.string(),
  expiresAt: zInstant,
});
export type SocialNonce = z.infer<typeof zSocialNonce>;

export const SOCIAL_ID_TOKEN_MAX = 8192;
export const SOCIAL_AUTH_CODE_MAX = 2048;

/** Body of `POST /v1/auth/apple` and `POST /v1/auth/google`. */
export const zSocialSignIn = z.object({
  idToken: z.string().min(1).max(SOCIAL_ID_TOKEN_MAX),
  /** The nonce from `POST /v1/auth/social/nonce`, as issued (not hashed). */
  nonce: z.string().min(1).max(256),
  /**
   * Apple only: the authorization code that came with the ID token. The server
   * exchanges it for a refresh token and keeps that to revoke it when the
   * account is deleted. Without it sign-in works, and deletion has nothing to
   * revoke. Ignored for Google.
   */
  authorizationCode: z.string().min(1).max(SOCIAL_AUTH_CODE_MAX).optional(),
  deviceId: zDeviceId.optional(),
  /** For a new account: Apple only gives the name to the app, not in the token. */
  displayName: zDisplayName.optional(),
  /** For a new account. Defaults to the device locale, then `en`. */
  locale: zLocale.optional(),
});
export type SocialSignIn = z.infer<typeof zSocialSignIn>;

/** What an Apple or Google sign-in answers: a `zSignedIn` and the email state. */
export const zSocialSession = zSignedIn.extend({
  /** `false`: the provider gave no verified email, so the email code flow is next. */
  emailVerified: z.boolean(),
});
export type SocialSession = z.infer<typeof zSocialSession>;

export const zProfile = z.object({
  userId: z.string(),
  /** `null` until the user picks a name (the profile step). */
  displayName: z.string().nullable(),
  avatarMediaId: z.string().nullable(),
  locale: z.string(),
  defaultUnits: zUnitSet,
  emailVerified: z.boolean(),
  /** The primary verified email, for the owner only. */
  email: z.string().nullable(),
  createdAt: zInstant,
});
export type Profile = z.infer<typeof zProfile>;

export const zProfileUpdate = z.object({
  displayName: zDisplayName.optional(),
  avatarMediaId: zMediaRef.nullable().optional(),
  locale: zLocale.optional(),
  defaultUnits: zUnitSet.optional(),
}).strict();
export type ProfileUpdate = z.infer<typeof zProfileUpdate>;

/** The answer to account deletion. Personal data is gone once this returns. */
export const zAccountDeletion = z.object({ deletedAt: zInstant });
export type AccountDeletion = z.infer<typeof zAccountDeletion>;

export const EXPORT_STATUSES = [
  "none",
  "pending",
  "ready",
  "failed",
  "expired",
] as const;

/**
 * The latest data export of the signed-in user (05 §5.6). `download` is a
 * short-lived link and only set while the archive is `ready`.
 */
export const zDataExport = z.object({
  status: z.enum(EXPORT_STATUSES),
  requestedAt: zInstant.nullable(),
  /** When the archive is removed. */
  expiresAt: zInstant.nullable(),
  download: z.object({ url: z.string(), expiresAt: zInstant }).nullable(),
});
export type DataExport = z.infer<typeof zDataExport>;

export const zDevice = z.object({
  deviceId: z.string(),
  platform: zPlatform,
  nativeBuild: z.string().nullable(),
  /** When the device's current session started. */
  signedInAt: zInstant,
  lastSeenAt: zInstant.nullable(),
  pushRegistered: z.boolean(),
  /** The device that made this request. */
  current: z.boolean(),
});
export type Device = z.infer<typeof zDevice>;

const zPushLocale = z.string().min(2).max(LOCALE_MAX).optional();
const zNativeToken = z.string().min(8).max(4096).regex(/^\S+$/);
// 65 bytes (uncompressed P-256 key) and 16 bytes, base64url without padding.
const zP256dh = z.string().regex(/^[A-Za-z0-9_-]{87}$/);
const zAuthSecret = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

/**
 * Push registration of a device, with `extra` fields (such as the path
 * parameter) added to every variant, so the document keeps the `oneOf`. The
 * server's registry validates again and is the authority (it also checks the
 * platform of the device).
 */
export function pushRegistration<S extends z.ZodRawShape>(extra: S) {
  return z.discriminatedUnion("provider", [
    z.object({
      provider: z.literal("apns"),
      token: zNativeToken,
      environment: z.enum(["sandbox", "production"]),
      bundleId: z.string().min(1).max(200),
      timeSensitiveEnabled: z.boolean().default(false),
      locale: zPushLocale,
    }).extend(extra),
    z.object({
      provider: z.literal("fcm"),
      token: zNativeToken,
      bundleId: z.string().min(1).max(200),
      locale: zPushLocale,
    }).extend(extra),
    z.object({
      provider: z.literal("webpush"),
      endpoint: z.url({ protocol: /^https$/ }).max(2048),
      keys: z.object({ p256dh: zP256dh, auth: zAuthSecret }),
      locale: zPushLocale,
    }).extend(extra),
  ]);
}

export const zPushRegistration = pushRegistration({});
export type PushRegistrationInput = z.input<typeof zPushRegistration>;
