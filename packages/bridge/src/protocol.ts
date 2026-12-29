// The bridge as data: every method and event with its payload schemas and the
// capability that gates it. The JSON Schema export (scripts/schema.ts) writes
// this out so the Swift/Kotlin plugin generators know the call shapes, and the
// web bridge uses it to turn unsupported calls into `BridgeError`s.
//
// `JetlagBridge` in bridge.ts is the typed view of the same surface. A test
// keeps the two in step.
import { z } from "zod";
import * as s from "./schemas.ts";

export interface MethodDef {
  /** Capability id that has to be in `hello().capabilities`, or null. */
  readonly capability: string | null;
  readonly params: readonly z.ZodType[];
  /** Resolved value schema. null means the method returns nothing. */
  readonly result: z.ZodType | null;
  /** Fire and forget: the TS signature returns void instead of a promise. */
  readonly sync?: true;
}

const none = null;
// Fresh instances each time: the schema export names schemas by identity.
const str = () => z.string();
const strList = () => z.array(z.string());

export const BRIDGE_METHODS = {
  hello: { capability: none, params: [], result: s.BridgeHello },

  "secureStore.get": {
    capability: "secureStore.v1",
    params: [s.SecureKey],
    result: str().nullable(),
  },
  "secureStore.set": {
    capability: "secureStore.v1",
    params: [s.SecureKey, str()],
    result: none,
  },
  "secureStore.delete": {
    capability: "secureStore.v1",
    params: [s.SecureKey],
    result: none,
  },

  "store.exec": {
    capability: "store.v1",
    params: [str(), z.array(s.SqlValue)],
    result: s.SqlResult,
  },
  "store.tx": {
    capability: "store.v1",
    params: [z.array(s.SqlOp)],
    result: z.array(s.SqlResult),
  },

  "auth.passkeyCreate": {
    capability: "auth.passkey.v1",
    params: [s.PasskeyCreationOptionsJSON],
    result: s.PasskeyRegistrationResponseJSON,
  },
  "auth.passkeyGet": {
    capability: "auth.passkey.v1",
    params: [s.PasskeyRequestOptionsJSON, s.PasskeyMode],
    result: s.PasskeyAuthenticationResponseJSON,
  },
  "auth.signInWithApple": {
    capability: "auth.apple.v1",
    params: [str()],
    result: s.AppleSignInResult,
  },
  "auth.signInWithGoogle": {
    capability: "auth.google.v1",
    params: [str()],
    result: s.GoogleSignInResult,
  },

  "location.permissionStatus": {
    capability: "location.permission.v1",
    params: [],
    result: s.LocationPermission,
  },
  "location.requestPermission": {
    capability: "location.permission.v1",
    params: [z.literal("whenInUse")],
    result: s.LocationPermission,
  },
  // The foreground position, for the page's own map, distances and answers: the
  // shell's one position source, so the page asks the OS once (the web has none
  // of these: it reads `navigator.geolocation`). Fixes come as `location.fix`
  // events while a watch runs.
  "location.getCurrent": {
    capability: "location.foreground.v1",
    // How old a held position may be, in milliseconds. 0: a new one.
    params: [z.number().int().nonnegative()],
    result: s.Fix,
  },
  "location.startWatch": {
    capability: "location.foreground.v1",
    params: [],
    result: none,
  },
  "location.stopWatch": {
    capability: "location.foreground.v1",
    params: [],
    result: none,
  },
  "location.startSession": {
    capability: "location.session.v1",
    params: [s.LocationSessionConfig],
    result: none,
  },
  "location.updateSession": {
    capability: "location.session.v1",
    params: [s.LocationSessionConfigPatch],
    result: none,
  },
  "location.stopSession": {
    capability: "location.session.v1",
    params: [],
    result: none,
  },
  "location.getStatus": {
    capability: "location.session.v1",
    params: [],
    result: s.LocationSessionStatus,
  },

  "courier.enqueue": {
    capability: "courier.v1",
    params: [s.CourierRequest],
    result: none,
  },
  "courier.status": {
    capability: "courier.v1",
    params: [strList()],
    result: z.array(s.CourierStatus),
  },

  "push.register": {
    capability: "push.register.v1",
    params: [],
    result: s.PushRegistration,
  },
  "push.permissionStatus": {
    capability: "push.permission.v1",
    params: [],
    result: s.NotifPermission,
  },
  "push.scheduleLocal": {
    capability: "push.local.v1",
    params: [z.array(s.LocalNotification)],
    result: none,
  },
  "push.cancelLocal": {
    capability: "push.local.v1",
    params: [strList()],
    result: none,
  },

  "liveActivity.start": {
    capability: "liveActivity.v1",
    params: [s.GameActivityState],
    result: s.LiveActivityHandle,
  },
  "liveActivity.update": {
    capability: "liveActivity.v1",
    params: [str(), s.GameActivityState],
    result: none,
  },
  "liveActivity.end": {
    capability: "liveActivity.v1",
    params: [str()],
    result: none,
  },

  "widget.setSnapshot": {
    capability: "widget.v1",
    params: [s.WidgetSnapshot],
    result: none,
  },

  "media.capturePhoto": {
    capability: "media.photo.v1",
    params: [s.CapturePhotoOptions],
    result: s.MediaFile,
  },
  "media.captureVideo": {
    capability: "media.video.v1",
    params: [s.CaptureVideoOptions],
    result: s.MediaFile,
  },
  "media.recordAudio": {
    capability: "media.audio.v1",
    params: [s.RecordAudioOptions],
    result: s.AudioRecording,
  },
  "media.stopAudio": {
    capability: "media.audio.v1",
    params: [],
    result: none,
  },
  "media.cancelAudio": {
    capability: "media.audio.v1",
    params: [],
    result: none,
  },
  // A paused recording stays one file: resuming appends to it.
  "media.pauseAudio": {
    capability: "media.audioPause.v1",
    params: [],
    result: none,
  },
  "media.resumeAudio": {
    capability: "media.audioPause.v1",
    params: [],
    result: none,
  },
  "media.pickFromLibrary": {
    capability: "media.library.v1",
    params: [s.PickFromLibraryOptions],
    result: z.array(s.MediaFile),
  },
  "media.upload": {
    capability: "media.upload.v1",
    params: [s.MediaFile, s.MultipartPlan],
    result: none,
  },
  "media.uploadStatus": {
    capability: "media.upload.v1",
    params: [str()],
    result: s.UploadStatus,
  },
  "media.discard": {
    capability: "media.upload.v1",
    params: [str()],
    result: none,
  },
  // An address the page can show or play a local file from (by its local id),
  // so the sender sees and hears their own message before it is uploaded.
  "media.localUrl": {
    capability: "media.localUrl.v1",
    params: [str()],
    result: str(),
  },

  "packs.download": {
    capability: "packs.v1",
    params: [s.PackManifest],
    result: none,
  },
  "packs.status": {
    capability: "packs.v1",
    params: [str()],
    result: s.PackStatus,
  },
  "packs.remove": { capability: "packs.v1", params: [str()], result: none },
  "packs.baseUrl": { capability: "packs.v1", params: [str()], result: str() },
  "packs.storage": {
    capability: "packs.v1",
    params: [],
    result: s.PackStorage,
  },

  "nav.setTabs": {
    capability: "nav.v1",
    params: [z.array(s.NativeTab)],
    result: none,
    sync: true,
  },
  "nav.select": {
    capability: "nav.v1",
    params: [str()],
    result: none,
    sync: true,
  },
  "nav.setTabBarHidden": {
    capability: "nav.v1",
    params: [z.boolean()],
    result: none,
    sync: true,
  },

  "nav.exitApp": {
    capability: "nav.back.v1",
    params: [],
    result: none,
    sync: true,
  },
  "nav.setBackHandled": {
    capability: "nav.back.v1",
    params: [z.boolean()],
    result: none,
    sync: true,
  },

  "navstack.cover": { capability: "navstack.v1", params: [], result: none },
  "navstack.uncover": {
    capability: "navstack.v1",
    params: [],
    result: none,
    sync: true,
  },
  "navstack.push": {
    capability: "navstack.v1",
    params: [s.NavStackEntry],
    result: none,
  },
  "navstack.replace": {
    capability: "navstack.v1",
    params: [s.NavStackEntry],
    result: none,
  },
  "navstack.reset": {
    capability: "navstack.v1",
    params: [z.array(s.NavStackEntry)],
    result: none,
  },
  "navstack.freeze": { capability: "navstack.v1", params: [], result: none },
  "navstack.thaw": {
    capability: "navstack.v1",
    params: [],
    result: none,
    sync: true,
  },
  "navstack.capture": {
    capability: "navstack.v1",
    params: [z.number().int().min(0)],
    result: none,
  },
  "navstack.pop": {
    capability: "navstack.v1",
    params: [z.number().int().min(1)],
    result: none,
  },
  "navstack.update": {
    capability: "navstack.v1",
    params: [s.NavStackEntry],
    result: none,
    sync: true,
  },
  "navstack.setBackGuarded": {
    capability: "navstack.v1",
    params: [z.boolean()],
    result: none,
    sync: true,
  },

  "ui.alert": {
    capability: "ui.native.v1",
    params: [s.NativeAlert],
    result: str().nullable(),
  },
  "ui.actionSheet": {
    capability: "ui.native.v1",
    params: [s.ActionSheetOptions],
    result: z.number().int().nullable(),
  },
  "ui.menu": {
    capability: "ui.native.v1",
    params: [s.MenuOptions],
    result: str().nullable(),
  },
  "ui.pickDateTime": {
    capability: "ui.dateTimePicker.v1",
    params: [s.PickDateTimeOptions],
    result: s.PickDateTimeOptions.shape.value.nullable(),
  },
  "ui.openSettings": {
    capability: "ui.openSettings.v1",
    params: [s.SettingsKind],
    result: none,
    sync: true,
  },

  "haptics.impact": {
    capability: "haptics.v1",
    params: [s.HapticImpactStyle, s.HapticIntensity.optional()],
    result: none,
    sync: true,
  },
  "haptics.notify": {
    capability: "haptics.v1",
    params: [s.HapticNotifyKind],
    result: none,
    sync: true,
  },
  "haptics.selection": {
    capability: "haptics.v1",
    params: [],
    result: none,
    sync: true,
  },

  // The native chrome follows the setting. The shell keeps it and applies it
  // at the next launch before the first frame.
  "appearance.set": {
    capability: "appearance.v1",
    params: [s.AppearanceMode],
    result: none,
    sync: true,
  },

  "share.share": {
    capability: "share.v1",
    params: [s.SharePayload],
    result: s.ShareResult,
  },

  "qr.scan": {
    capability: "qr.v1",
    params: [],
    result: s.QrScanResult.nullable(),
  },

  "app.keepAwake": {
    capability: "app.keepAwake.v1",
    params: [z.boolean()],
    result: none,
    sync: true,
  },

  "liveUpdate.current": {
    capability: "liveUpdate.v1",
    params: [],
    result: s.BundleInfo,
  },
  "liveUpdate.ready": { capability: "liveUpdate.v1", params: [], result: none },

  "diagnostics.lastSessionEnd": {
    capability: "diagnostics.v1",
    params: [],
    result: s.SessionEnd,
  },
  "diagnostics.webViewCrashes": {
    capability: "diagnostics.v1",
    params: [],
    result: z.number().int().nonnegative(),
  },
} as const satisfies Record<string, MethodDef>;

export interface EventDef {
  readonly capability: string;
  readonly payload: z.ZodType;
}

/** Events delivered through each group's `addListener`. */
export const BRIDGE_EVENTS = {
  "location.fix": { capability: "location.fix.v1", payload: s.Fix },
  // The native session changed state without the web layer asking.
  "location.status": {
    capability: "location.status.v1",
    payload: s.LocationSessionStatus,
  },
  "courier.delivered": {
    capability: "courier.v1",
    payload: s.CourierDelivered,
  },
  "courier.failed": { capability: "courier.v1", payload: s.CourierFailed },
  "push.tap": { capability: "push.events.v1", payload: s.PushTap },
  "push.received": { capability: "push.events.v1", payload: s.PushReceived },
  "push.tokenRefresh": {
    capability: "push.events.v1",
    payload: s.PushRegistration,
  },
  "media.audioLevel": {
    capability: "media.audioLevel.v1",
    payload: s.AudioLevel,
  },
  "media.uploadChanged": {
    capability: "media.uploadEvents.v1",
    payload: s.UploadStatus,
  },
  "nav.tabSelect": { capability: "nav.v1", payload: s.NavSelect },
  "nav.tabReselect": { capability: "nav.v1", payload: s.NavSelect },
  "nav.back": { capability: "nav.back.v1", payload: z.object({}) },
  "nav.backProgress": { capability: "nav.back.v1", payload: s.BackProgress },
  "nav.backCommit": { capability: "nav.back.v1", payload: z.object({}) },
  "nav.backCancel": { capability: "nav.back.v1", payload: z.object({}) },
  "navstack.didPop": { capability: "navstack.v1", payload: s.NavStackPop },
  "navstack.backRequested": {
    capability: "navstack.v1",
    payload: z.object({}),
  },
  "navstack.barItem": {
    capability: "navstack.v1",
    payload: s.NavStackBarItemTap,
  },
  "app.urlOpen": { capability: "app.urlOpen.v1", payload: s.UrlOpen },
  "app.stateChange": {
    capability: "app.stateChange.v1",
    payload: s.AppStateChange,
  },
  "app.memoryWarning": {
    capability: "app.memoryWarning.v1",
    payload: s.MemoryWarning,
  },
  "app.networkChange": {
    capability: "app.networkChange.v1",
    payload: s.NetworkChange,
  },
} as const satisfies Record<string, EventDef>;

export type MethodName = keyof typeof BRIDGE_METHODS;
export type EventName = keyof typeof BRIDGE_EVENTS;

/** Every capability id this version of the bridge defines. */
export type Capability = Exclude<
  | (typeof BRIDGE_METHODS)[MethodName]["capability"]
  | (typeof BRIDGE_EVENTS)[EventName]["capability"],
  null
>;

export const ALL_CAPABILITIES: readonly Capability[] = [
  ...new Set([
    ...Object.values(BRIDGE_METHODS).map((m) => m.capability),
    ...Object.values(BRIDGE_EVENTS).map((e) => e.capability),
  ].filter((c): c is Capability => c !== null)),
];
