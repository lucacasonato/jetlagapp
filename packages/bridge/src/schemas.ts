// Payload schemas for everything that crosses the bridge (05 §1.7).
//
// These are the single source of truth: the TS types are inferred from them
// and the JSON Schema export (scripts/schema.ts) feeds the Swift `Codable` and
// Kotlin `@Serializable` generators. Keep them JSON-only: no transforms, no
// dates, no numbers for times. Time values are strings (05 §2.6.2). No
// user-visible text: payloads carry message keys and arguments (05 §1.7).
import { z } from "zod";
import {
  DurationString,
  InstantString,
  TimeZoneId,
  ZonedDateTimeString,
} from "./time.ts";

/** Schemas that get a name in the JSON Schema export, in registration order. */
export const namedSchemas: [id: string, schema: z.ZodType][] = [];

function named<T extends z.ZodType>(id: string, schema: T): T {
  namedSchemas.push([id, schema]);
  return schema;
}

named("InstantString", InstantString);
named("DurationString", DurationString);
named("ZonedDateTimeString", ZonedDateTimeString);
named("TimeZoneId", TimeZoneId);

const nonNegInt = z.number().int().nonnegative();

/** Message arguments for key-based text (05 §15). */
export const MessageArgs = named(
  "MessageArgs",
  z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
);
export type MessageArgs = z.infer<typeof MessageArgs>;

const jsonObject = () => z.record(z.string(), z.unknown());
export type JsonObject = z.infer<ReturnType<typeof jsonObject>>;

// --- Versioning and hello (05 §1.5, §1.7) ---------------------------------

export const BridgeVersion = named(
  "BridgeVersion",
  z.object({ major: nonNegInt, minor: nonNegInt }),
);
export type BridgeVersion = z.infer<typeof BridgeVersion>;

export const Platform = named("Platform", z.enum(["ios", "android", "web"]));
export type Platform = z.infer<typeof Platform>;

export const BridgeHello = named(
  "BridgeHello",
  z.object({
    bridgeVersion: BridgeVersion,
    nativeBuild: z.string().meta({
      description: 'Native build id, e.g. "2026.12.3". "web" on the web.',
    }),
    platform: Platform,
    osVersion: z.string(),
    locale: z.string(),
    capabilities: z.array(z.string()).meta({
      description:
        'Capability ids such as "liveActivity.v1". Unknown ids must be ignored.',
    }),
  }),
);
export type BridgeHello = z.infer<typeof BridgeHello>;

// --- Secure store and local store -----------------------------------------

export const SecureKey = named(
  "SecureKey",
  z.string().regex(/^[a-z][A-Za-z0-9._-]{0,63}$/),
);
export type SecureKey = z.infer<typeof SecureKey>;

export const SqlValue = named(
  "SqlValue",
  z.union([z.string(), z.number(), z.null()]),
);
export type SqlValue = z.infer<typeof SqlValue>;

export const SqlOp = named(
  "SqlOp",
  z.object({ sql: z.string(), params: z.array(SqlValue) }),
);
export type SqlOp = z.infer<typeof SqlOp>;

export const SqlResult = named(
  "SqlResult",
  z.object({
    rows: z.array(z.record(z.string(), SqlValue)),
    changes: nonNegInt,
    lastInsertRowid: z.number().int().nullable(),
  }),
);
export type SqlResult = z.infer<typeof SqlResult>;

// --- Auth -----------------------------------------------------------------

/** WebAuthn `*OptionsJSON` / `*ResponseJSON` objects, passed through as is. */
export const PasskeyCreationOptionsJSON = named(
  "PasskeyCreationOptionsJSON",
  jsonObject(),
);
export const PasskeyRequestOptionsJSON = named(
  "PasskeyRequestOptionsJSON",
  jsonObject(),
);
export const PasskeyRegistrationResponseJSON = named(
  "PasskeyRegistrationResponseJSON",
  jsonObject(),
);
export const PasskeyAuthenticationResponseJSON = named(
  "PasskeyAuthenticationResponseJSON",
  jsonObject(),
);
export const PasskeyMode = named("PasskeyMode", z.enum(["modal", "autofill"]));
export type PasskeyMode = z.infer<typeof PasskeyMode>;

export const NameParts = named(
  "NameParts",
  z.object({
    givenName: z.string().optional(),
    familyName: z.string().optional(),
  }),
);
export type NameParts = z.infer<typeof NameParts>;

export const AppleSignInResult = named(
  "AppleSignInResult",
  z.object({
    idToken: z.string(),
    authorizationCode: z.string(),
    fullName: NameParts.optional(),
    email: z.string().optional(),
  }),
);
export type AppleSignInResult = z.infer<typeof AppleSignInResult>;

export const GoogleSignInResult = named(
  "GoogleSignInResult",
  z.object({ idToken: z.string() }),
);
export type GoogleSignInResult = z.infer<typeof GoogleSignInResult>;

// --- Location (05 §8) -----------------------------------------------------

export const LocationPermission = named(
  "LocationPermission",
  z.object({
    authorization: z.enum([
      "notDetermined",
      "denied",
      "restricted",
      "whenInUse",
    ]),
    accuracy: z.enum(["full", "reduced", "unknown"]),
  }),
);
export type LocationPermission = z.infer<typeof LocationPermission>;

export const LocationProfile = named(
  "LocationProfile",
  z.enum(["active", "endgame-hider", "paused", "rest", "off"]),
);
export type LocationProfile = z.infer<typeof LocationProfile>;

/** Server clock minus device clock. It can be negative, which a duration cannot. */
export const ClockOffset = named(
  "ClockOffset",
  z.string().regex(/^-?PT(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?$/).meta({
    description:
      "Signed ISO 8601 duration with exact units, such as PT1.5S or -PT2S.",
  }),
);
export type ClockOffset = z.infer<typeof ClockOffset>;

export const LocationSessionConfig = named(
  "LocationSessionConfig",
  z.object({
    gameId: z.string(),
    uploadUrl: z.url(),
    uploadToken: z.string(),
    profile: LocationProfile,
    until: InstantString,
    clockOffset: ClockOffset.optional().meta({
      description:
        "Server time minus device time, as last measured. Added to each fix's capture time.",
    }),
  }),
);
export type LocationSessionConfig = z.infer<typeof LocationSessionConfig>;

export const LocationSessionConfigPatch = named(
  "LocationSessionConfigPatch",
  LocationSessionConfig.partial(),
);
export type LocationSessionConfigPatch = z.infer<
  typeof LocationSessionConfigPatch
>;

/** A position fix. Units are SI (meters, m/s, degrees); the UI formats them. */
export const Fix = named(
  "Fix",
  z.object({
    at: InstantString,
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    acc: z.number().nonnegative().meta({
      description: "Horizontal accuracy in meters.",
    }),
    speed: z.number().nonnegative().optional().meta({
      description: "Meters per second.",
    }),
    heading: z.number().min(0).max(360).optional().meta({
      description: "Degrees clockwise from true north.",
    }),
  }),
);
export type Fix = z.infer<typeof Fix>;

/** Why a session is not running. The web layer decides what to do about it. */
export const LocationStopReason = named(
  "LocationStopReason",
  z.enum([
    // The user pressed "Stop for now" on the ongoing notification.
    "user",
    // `until` passed.
    "until",
    // The server answered that nobody should share now (pause, rest).
    "server",
    // The server refused the sender, or the permission is gone.
    "rejected",
    // The web layer called `stopSession`.
    "stopped",
  ]),
);
export type LocationStopReason = z.infer<typeof LocationStopReason>;

export const LocationSessionStatus = named(
  "LocationSessionStatus",
  z.object({
    state: z.enum(["idle", "running", "paused", "stopped"]),
    reason: LocationStopReason.optional(),
    profile: LocationProfile.nullable(),
    lastFixAt: InstantString.nullable(),
    lastUploadAt: InstantString.nullable(),
    queued: nonNegInt,
    battery: z.object({
      level: z.number().min(0).max(1),
      lowPower: z.boolean(),
    }).nullable(),
  }),
);
export type LocationSessionStatus = z.infer<typeof LocationSessionStatus>;

// --- Courier (05 §4.6.4) --------------------------------------------------

export const CourierRequest = named(
  "CourierRequest",
  z.object({
    id: z.string(),
    method: z.enum(["POST", "PUT", "PATCH", "DELETE"]),
    path: z.string().startsWith("/v1/").meta({
      description:
        "Must match the native allow-list; the courier rejects other paths.",
    }),
    headers: z.record(z.string(), z.string()).meta({
      description: "Includes Idempotency-Key.",
    }),
    body: z.string().nullable().meta({ description: "JSON text." }),
    notAfter: InstantString,
  }),
);
export type CourierRequest = z.infer<typeof CourierRequest>;

/**
 * `problemCode` of a failed courier request that the server never judged: the
 * courier stopped trying (past `notAfter`, too many failures, a request it
 * would not send). The web layer sends the intent itself. Any other code is
 * the server's own refusal.
 */
export const COURIER_UNDELIVERED = "courier.undelivered";

export const CourierStatus = named(
  "CourierStatus",
  z.discriminatedUnion("state", [
    z.object({ id: z.string(), state: z.literal("queued") }),
    z.object({ id: z.string(), state: z.literal("sent") }),
    z.object({
      id: z.string(),
      state: z.literal("delivered"),
      receivedAt: InstantString,
    }),
    z.object({
      id: z.string(),
      state: z.literal("failed"),
      problemCode: z.string(),
    }),
  ]),
);
export type CourierStatus = z.infer<typeof CourierStatus>;

export const CourierDelivered = named(
  "CourierDelivered",
  z.object({ id: z.string(), receivedAt: InstantString }),
);
export type CourierDelivered = z.infer<typeof CourierDelivered>;

export const CourierFailed = named(
  "CourierFailed",
  z.object({ id: z.string(), problemCode: z.string() }),
);
export type CourierFailed = z.infer<typeof CourierFailed>;

// --- Push (05 §7) ---------------------------------------------------------

export const PushRegistration = named(
  "PushRegistration",
  z.discriminatedUnion("provider", [
    z.object({
      provider: z.enum(["apns", "fcm"]),
      token: z.string(),
      environment: z.enum(["sandbox", "production"]),
    }),
    z.object({
      provider: z.literal("webpush"),
      endpoint: z.url(),
      keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }),
  ]),
);
export type PushRegistration = z.infer<typeof PushRegistration>;

export const NotifPermission = named(
  "NotifPermission",
  z.object({
    authorization: z.enum(["notDetermined", "denied", "granted"]),
    timeSensitive: z.boolean().meta({
      description: "iOS time-sensitive interruption level. false elsewhere.",
    }),
  }),
);
export type NotifPermission = z.infer<typeof NotifPermission>;

export const LocalNotification = named(
  "LocalNotification",
  z.object({
    id: z.string(),
    fireAt: InstantString,
    messageKey: z.string(),
    args: MessageArgs,
    category: z.string().meta({
      description:
        'Notification category: "deadline" for reminders, otherwise "game" or "chat". Also picks the Android channel and the iOS interruption level.',
    }),
    threadId: z.string(),
    collapseId: z.string().optional().meta({
      description:
        "Replaces a shown notification with the same collapse id. The server uses the same ids for its pushes.",
    }),
    route: z.string().optional().meta({
      description:
        'The in-app path a tap opens, such as "/games/g1/questions/q1" (03 §1.4). Without it a tap opens the game of `threadId`.',
    }),
  }),
);
export type LocalNotification = z.infer<typeof LocalNotification>;

const pushPayload = () =>
  z.object({
    id: z.string().nullable(),
    category: z.string().nullable(),
    threadId: z.string().nullable(),
    data: z.record(z.string(), z.string()),
  });

export const PushTap = named("PushTap", pushPayload());
export type PushTap = z.infer<typeof PushTap>;

export const PushReceived = named("PushReceived", pushPayload());
export type PushReceived = z.infer<typeof PushReceived>;

// --- Live Activity and widget (05 §8.1) -----------------------------------

// The run Live Activity (NAT-04a, 03 §7.3): role, the run clock, the pending
// deadline and the sharing state. The widget payload below is still provisional.
export const GameActivityState = named(
  "GameActivityState",
  z.object({
    gameId: z.string(),
    role: z.enum(["hider", "seeker"]),
    phase: z.enum(["hiding", "seeking", "endgame", "paused", "rest"]),
    clock: z.object({
      direction: z.enum(["up", "down"]).meta({
        description:
          '"down" counts down to `at` (the hiding period). "up" counts up from `at` (the run).',
      }),
      at: InstantString,
    }).nullable(),
    until: InstantString.meta({
      description:
        "End of the run or game day. The activity goes stale there and the shell ends it.",
    }),
    pendingDeadline: z.object({
      messageKey: z.string(),
      args: MessageArgs,
      at: InstantString,
    }).nullable(),
    sharing: z.enum(["sharing", "stopped", "off"]),
  }),
);
export type GameActivityState = z.infer<typeof GameActivityState>;

export const LiveActivityHandle = named(
  "LiveActivityHandle",
  z.object({ activityId: z.string(), pushToken: z.string().optional() }),
);
export type LiveActivityHandle = z.infer<typeof LiveActivityHandle>;

export const WidgetSnapshot = named(
  "WidgetSnapshot",
  z.object({
    gameId: z.string().nullable(),
    titleKey: z.string(),
    args: MessageArgs,
    nextDeadlineAt: InstantString.nullable(),
  }),
);
export type WidgetSnapshot = z.infer<typeof WidgetSnapshot>;

// --- Media (05 §3.4) ------------------------------------------------------

export const MediaKind = named(
  "MediaKind",
  z.enum(["image", "video", "audio"]),
);
export type MediaKind = z.infer<typeof MediaKind>;

/** A captured file. The bytes stay where the capture happened. */
export const MediaFile = named(
  "MediaFile",
  z.object({
    id: z.string().meta({ description: "Local id, not the server mediaId." }),
    kind: MediaKind,
    mime: z.string(),
    bytes: nonNegInt,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    thumbSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    width: nonNegInt.optional(),
    height: nonNegInt.optional(),
    duration: DurationString.optional(),
  }),
);
export type MediaFile = z.infer<typeof MediaFile>;

export const AudioRecording = named(
  "AudioRecording",
  MediaFile.extend({ kind: z.literal("audio"), duration: DurationString }),
);
export type AudioRecording = z.infer<typeof AudioRecording>;

export const AudioLevel = named(
  "AudioLevel",
  z.object({ level: z.number().min(0).max(1) }),
);
export type AudioLevel = z.infer<typeof AudioLevel>;

export const CapturePhotoOptions = named(
  "CapturePhotoOptions",
  z.object({
    lens: z.literal("default"),
    maxEdge: z.number().int().positive(),
    quality: z.number().min(0).max(1),
  }),
);
export type CapturePhotoOptions = z.infer<typeof CapturePhotoOptions>;

export const CaptureVideoOptions = named(
  "CaptureVideoOptions",
  z.object({
    maxDuration: DurationString,
    maxEdge: z.number().int().positive(),
  }),
);
export type CaptureVideoOptions = z.infer<typeof CaptureVideoOptions>;

export const RecordAudioOptions = named(
  "RecordAudioOptions",
  z.object({ maxDuration: DurationString }),
);
export type RecordAudioOptions = z.infer<typeof RecordAudioOptions>;

export const PickFromLibraryOptions = named(
  "PickFromLibraryOptions",
  z.object({
    kinds: z.array(z.enum(["image", "video"])).min(1),
    multiple: z.boolean(),
    maxEdge: z.number().int().positive(),
    quality: z.number().min(0).max(1),
  }),
);
export type PickFromLibraryOptions = z.infer<typeof PickFromLibraryOptions>;

const presignedUrl = z.url();

/** Headers a presigned request is signed with. The PUT must send them as given. */
export const UploadHeaders = named(
  "UploadHeaders",
  z.record(z.string(), z.string()),
);
export type UploadHeaders = z.infer<typeof UploadHeaders>;

/**
 * The `POST /v1/media` response, or the `GET /v1/media/{id}/upload` response
 * when resuming. A resume plan lists only the parts still missing in `parts`
 * and the ones the bucket already has in `completed`.
 */
export const MultipartPlan = named(
  "MultipartPlan",
  z.object({
    mediaId: z.string(),
    thumb: z.object({
      url: presignedUrl,
      headers: UploadHeaders.optional(),
    }).nullable(),
    upload: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("single"),
        url: presignedUrl,
        headers: UploadHeaders.optional(),
      }),
      z.object({
        kind: z.literal("multipart"),
        uploadId: z.string(),
        partSize: z.number().int().positive(),
        parts: z.array(z.object({
          n: z.number().int().positive(),
          url: presignedUrl,
        })),
        completed: z.array(z.object({
          n: z.number().int().positive(),
          etag: z.string(),
        })).optional(),
        expiresAt: InstantString,
      }),
    ]),
  }),
);
export type MultipartPlan = z.infer<typeof MultipartPlan>;

export const UploadStatus = named(
  "UploadStatus",
  z.object({
    mediaId: z.string(),
    state: z.enum(["unknown", "queued", "uploading", "uploaded", "failed"]),
    bytesSent: nonNegInt,
    thumbUploaded: z.boolean(),
    completedParts: z.array(z.object({
      n: z.number().int().positive(),
      etag: z.string(),
    })),
    problemCode: z.string().optional(),
  }),
);
export type UploadStatus = z.infer<typeof UploadStatus>;

// --- Offline packs (05 §4.6.6) --------------------------------------------

export const PackManifest = named(
  "PackManifest",
  z.object({
    mapVersionId: z.string(),
    files: z.array(z.object({
      path: z.string().meta({
        description:
          "Object key `maps/pm/{mapVersionId}/{sha256}.{ext}`. The last segment is the file name in the pack and in the served URL.",
      }),
      url: presignedUrl,
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      bytes: nonNegInt,
      chunk: z.object({
        bytes: z.number().int().positive(),
        sha256: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
      }).optional().meta({
        description:
          "Files larger than one chunk: one hash per chunk, the last chunk is the short one. The download resumes and verifies per chunk.",
      }),
    })).meta({
      description:
        "Content-addressed: a file with the same name in another complete pack is reused instead of downloaded.",
    }),
    /** When the presigned URLs stop working. */
    expiresAt: InstantString,
  }),
);
export type PackManifest = z.infer<typeof PackManifest>;

export const PackStatus = named(
  "PackStatus",
  z.object({
    mapVersionId: z.string(),
    state: z.enum([
      "absent",
      "queued",
      "downloading",
      "verifying",
      "complete",
      "failed",
    ]),
    bytesDownloaded: nonNegInt,
    totalBytes: nonNegInt,
    problemCode: z.string().optional(),
  }),
);
export type PackStatus = z.infer<typeof PackStatus>;

export const PackStorage = named(
  "PackStorage",
  z.object({ used: nonNegInt, free: nonNegInt }),
);
export type PackStorage = z.infer<typeof PackStorage>;

// --- Native navigation and UI (05 §1.4) -----------------------------------

export const NativeTab = named(
  "NativeTab",
  z.object({
    id: z.string(),
    messageKey: z.string(),
    icon: z.string().meta({ description: "SF Symbol or icon id." }),
    badge: nonNegInt.nullable().meta({
      description: "A count, or null for none. 0 shows nothing.",
    }),
    dot: z.boolean().meta({
      description: "Shows a dot when `badge` is null: new activity, no count.",
    }),
  }),
);
export type NativeTab = z.infer<typeof NativeTab>;

export const NavSelect = named("NavSelect", z.object({ id: z.string() }));
export type NavSelect = z.infer<typeof NavSelect>;

export const BackProgress = named(
  "BackProgress",
  z.object({
    progress: z.number().min(0).max(1),
    edge: z.enum(["left", "right"]),
  }),
);
export type BackProgress = z.infer<typeof BackProgress>;

// The native navigation stack (iOS): a `UINavigationController` owns the
// screens and the one web view moves to the one on top (05 §1.4).
export const NavStackBarItem = named(
  "NavStackBarItem",
  z.object({
    id: z.string(),
    icon: z.string().meta({ description: "Icon id or SF Symbol." }),
    label: z.string().meta({ description: "The accessibility label." }),
  }),
);
export type NavStackBarItem = z.infer<typeof NavStackBarItem>;

export const NavStackEntry = named(
  "NavStackEntry",
  z.object({
    route: z.string().meta({ description: "The path, with query." }),
    title: z.string(),
    barHidden: z.boolean().meta({
      description: "The screen draws its own bar (a large title), or none.",
    }),
    trailing: z.array(NavStackBarItem).meta({
      description: "Buttons at the end of the bar. `barItem` reports a tap.",
    }),
  }),
);
export type NavStackEntry = z.infer<typeof NavStackEntry>;

export const NavStackPop = named(
  "NavStackPop",
  z.object({
    route: z.string().meta({ description: "The route now on top." }),
    count: nonNegInt.meta({ description: "How many screens went away." }),
  }),
);
export type NavStackPop = z.infer<typeof NavStackPop>;

export const NavStackBarItemTap = named(
  "NavStackBarItemTap",
  z.object({ id: z.string() }),
);
export type NavStackBarItemTap = z.infer<typeof NavStackBarItemTap>;

export const NativeAction = named(
  "NativeAction",
  z.object({
    id: z.string(),
    labelKey: z.string(),
    args: MessageArgs.optional(),
    style: z.enum(["default", "cancel", "destructive"]),
  }),
);
export type NativeAction = z.infer<typeof NativeAction>;

export const NativeAlert = named(
  "NativeAlert",
  z.object({
    titleKey: z.string(),
    messageKey: z.string().optional(),
    args: MessageArgs,
    actions: z.array(NativeAction).min(1),
  }),
);
export type NativeAlert = z.infer<typeof NativeAlert>;

export const ActionSheetOptions = named(
  "ActionSheetOptions",
  z.object({
    titleKey: z.string().optional(),
    args: MessageArgs,
    actions: z.array(NativeAction).min(1),
  }),
);
export type ActionSheetOptions = z.infer<typeof ActionSheetOptions>;

/** A rectangle in CSS pixels, relative to the viewport. */
export const ViewportRect = named(
  "ViewportRect",
  z.object({
    x: z.number(),
    y: z.number(),
    width: z.number().nonnegative(),
    height: z.number().nonnegative(),
  }),
);
export type ViewportRect = z.infer<typeof ViewportRect>;

export const MenuOptions = named(
  "MenuOptions",
  z.object({
    titleKey: z.string().optional(),
    args: MessageArgs,
    items: z.array(NativeAction).min(1),
    anchor: ViewportRect.meta({
      description: "The control the menu opens from.",
    }),
  }),
);
export type MenuOptions = z.infer<typeof MenuOptions>;

export const PickDateTimeOptions = named(
  "PickDateTimeOptions",
  z.object({ value: ZonedDateTimeString, zone: TimeZoneId }),
);
export type PickDateTimeOptions = z.infer<typeof PickDateTimeOptions>;

export const SettingsKind = named(
  "SettingsKind",
  z.enum(["app", "notifications", "location"]),
);
export type SettingsKind = z.infer<typeof SettingsKind>;

// --- Haptics, share, QR ---------------------------------------------------

export const HapticImpactStyle = named(
  "HapticImpactStyle",
  z.enum(["light", "medium", "heavy", "soft", "rigid"]),
);
export type HapticImpactStyle = z.infer<typeof HapticImpactStyle>;

/**
 * How strong an impact is, 0 to 1 (UIKit's `impactOccurred(intensity:)`).
 * Without it the generator plays its own strength.
 */
export const HapticIntensity = named(
  "HapticIntensity",
  z.number().min(0).max(1),
);
export type HapticIntensity = z.infer<typeof HapticIntensity>;

export const HapticNotifyKind = named(
  "HapticNotifyKind",
  z.enum(["success", "warning", "error"]),
);
export type HapticNotifyKind = z.infer<typeof HapticNotifyKind>;

// --- Appearance -------------------------------------------------------------

/** The appearance setting: follow the system, or always light or dark. */
export const AppearanceMode = named(
  "AppearanceMode",
  z.enum(["system", "light", "dark"]),
);
export type AppearanceMode = z.infer<typeof AppearanceMode>;

export const SharePayload = named(
  "SharePayload",
  z.object({
    url: z.url().optional(),
    textKey: z.string().optional(),
    args: MessageArgs.optional(),
  }),
);
export type SharePayload = z.infer<typeof SharePayload>;

export const ShareResult = named(
  "ShareResult",
  z.object({ completed: z.boolean() }),
);
export type ShareResult = z.infer<typeof ShareResult>;

export const QrScanResult = named(
  "QrScanResult",
  z.object({ text: z.string() }),
);
export type QrScanResult = z.infer<typeof QrScanResult>;

// --- App, live update, diagnostics ----------------------------------------

export const UrlOpen = named("UrlOpen", z.object({ url: z.string() }));
export type UrlOpen = z.infer<typeof UrlOpen>;

export const AppStateChange = named(
  "AppStateChange",
  z.object({ state: z.enum(["active", "inactive", "background"]) }),
);
export type AppStateChange = z.infer<typeof AppStateChange>;

export const MemoryWarning = named("MemoryWarning", z.object({}));
export type MemoryWarning = z.infer<typeof MemoryWarning>;

export const NetworkChange = named(
  "NetworkChange",
  z.object({
    online: z.boolean(),
    connection: z.enum(["wifi", "cellular", "none", "other", "unknown"]),
  }),
);
export type NetworkChange = z.infer<typeof NetworkChange>;

export const BundleInfo = named(
  "BundleInfo",
  z.object({
    bundleId: z.string(),
    builtIn: z.boolean(),
    channel: z.string().nullable(),
  }),
);
export type BundleInfo = z.infer<typeof BundleInfo>;

export const SessionEnd = named(
  "SessionEnd",
  z.object({
    kind: z.enum([
      "clean",
      "crash",
      "anr",
      "killedBySystem",
      "userForceQuit",
      "unknown",
    ]),
    at: InstantString.optional(),
  }),
);
export type SessionEnd = z.infer<typeof SessionEnd>;
