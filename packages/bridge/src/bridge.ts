// The typed bridge surface (05 §1.7). Payload types are inferred from the
// schemas in schemas.ts. Method and event names, and the capability behind
// each, are in protocol.ts.
import type { z } from "zod";
import type { BRIDGE_EVENTS, EventName } from "./protocol.ts";
import type * as s from "./schemas.ts";

export interface Handle {
  remove(): void;
}

type GroupEvents<G extends string> = {
  [K in EventName as K extends `${G}.${infer N}` ? N : never]: z.infer<
    (typeof BRIDGE_EVENTS)[K]["payload"]
  >;
};

interface Listenable<G extends string> {
  addListener<E extends keyof GroupEvents<G>>(
    event: E,
    callback: (payload: GroupEvents<G>[E]) => void,
  ): Handle;
}

/**
 * Anything the platform can't do is still present on the object. Calling it
 * rejects with `BridgeError("unsupported")`, and `addListener` throws it.
 * Screens avoid that by checking `capabilities` first.
 */
export interface JetlagBridge {
  /**
   * Capability ids this platform supports (the same list `hello()` returns).
   * Ids from a newer bridge may appear: ignore ones you don't know.
   * Native wrappers must fill this in from `hello()` before handing the
   * bridge to the app.
   */
  readonly capabilities: ReadonlySet<string>;

  hello(): Promise<s.BridgeHello>;

  /** Keychain (AfterFirstUnlockThisDeviceOnly) / Keystore-backed. Native only. */
  secureStore: {
    get(key: s.SecureKey): Promise<string | null>;
    set(key: s.SecureKey, value: string): Promise<void>;
    delete(key: s.SecureKey): Promise<void>;
  };

  /** Durable local DB for outbox, cursors and cached views (05 §4.6). */
  store: {
    exec(sql: string, params: s.SqlValue[]): Promise<s.SqlResult>;
    tx(ops: s.SqlOp[]): Promise<s.SqlResult[]>;
  };

  /**
   * Sign-in (05 §5.3). Passkeys take the server's WebAuthn options JSON and
   * return the response JSON, on the web and in the shells. In the shells
   * `autofill` is not available: ask for `modal`.
   *
   * Apple and Google put the nonce they are given into the ID token. Pass the
   * SHA-256 of the server's nonce as lower-case hex to both, and the nonce
   * itself to the sign-in route. Apple's `authorizationCode` goes to the
   * server too: it keeps the refresh token that it revokes on deletion.
   * The web has only passkeys here; Apple and Google there are the providers'
   * own scripts. Android has Google, and Apple is the web flow.
   */
  auth: {
    passkeyCreate(
      options: z.infer<typeof s.PasskeyCreationOptionsJSON>,
    ): Promise<z.infer<typeof s.PasskeyRegistrationResponseJSON>>;
    passkeyGet(
      options: z.infer<typeof s.PasskeyRequestOptionsJSON>,
      mode: s.PasskeyMode,
    ): Promise<z.infer<typeof s.PasskeyAuthenticationResponseJSON>>;
    signInWithApple(nonceHash: string): Promise<s.AppleSignInResult>;
    signInWithGoogle(nonce: string): Promise<s.GoogleSignInResult>;
  };

  /** 05 §8. Never asks for "always". */
  location: Listenable<"location"> & {
    permissionStatus(): Promise<s.LocationPermission>;
    requestPermission(level: "whenInUse"): Promise<s.LocationPermission>;
    /**
     * One foreground position, native only (the web page reads
     * `navigator.geolocation`). A held fix up to `maxAgeMs` old will do; `0`
     * asks for a new one. Rejects with `permissionDenied` or `failed`.
     */
    getCurrent(maxAgeMs: number): Promise<s.Fix>;
    /** Starts `location.fix` events for the page's own position. */
    startWatch(): Promise<void>;
    stopWatch(): Promise<void>;
    /** Native upload session. Must be called while foregrounded. */
    startSession(config: s.LocationSessionConfig): Promise<void>;
    updateSession(patch: s.LocationSessionConfigPatch): Promise<void>;
    stopSession(): Promise<void>;
    getStatus(): Promise<s.LocationSessionStatus>;
  };

  /** Deliver deadline-critical intents while the webview is suspended (05 §4.6.4). */
  courier: Listenable<"courier"> & {
    enqueue(request: s.CourierRequest): Promise<void>;
    status(ids: string[]): Promise<s.CourierStatus[]>;
  };

  push: Listenable<"push"> & {
    register(): Promise<s.PushRegistration>;
    permissionStatus(): Promise<s.NotifPermission>;
    scheduleLocal(notifications: s.LocalNotification[]): Promise<void>;
    cancelLocal(ids: string[]): Promise<void>;
  };

  /** iOS Live Activity. Android: ongoing notification equivalent. */
  liveActivity: {
    start(state: s.GameActivityState): Promise<s.LiveActivityHandle>;
    update(activityId: string, state: s.GameActivityState): Promise<void>;
    end(activityId: string): Promise<void>;
  };
  widget: { setSnapshot(snapshot: s.WidgetSnapshot): Promise<void> };

  /** 05 §3.4. Captured files are re-encoded and carry no metadata. */
  media: Listenable<"media"> & {
    capturePhoto(options: s.CapturePhotoOptions): Promise<s.MediaFile>;
    captureVideo(options: s.CaptureVideoOptions): Promise<s.MediaFile>;
    /**
     * Resolves when recording ends: `stopAudio()`, `maxDuration`, or rejects
     * with `cancelled` after `cancelAudio()`. Level values stream through
     * the `audioLevel` event meanwhile.
     */
    recordAudio(options: s.RecordAudioOptions): Promise<s.AudioRecording>;
    stopAudio(): Promise<void>;
    cancelAudio(): Promise<void>;
    /**
     * Pauses the recording; `resumeAudio()` carries on in the same file.
     * Paused time does not count toward `maxDuration` or the duration, and
     * no levels arrive meanwhile. `media.audioPause.v1`.
     */
    pauseAudio(): Promise<void>;
    resumeAudio(): Promise<void>;
    pickFromLibrary(options: s.PickFromLibraryOptions): Promise<s.MediaFile[]>;
    /** Queues the upload and returns. Poll `uploadStatus`. Call again with a fresh plan to resume. */
    upload(file: s.MediaFile, plan: s.MultipartPlan): Promise<void>;
    uploadStatus(mediaId: string): Promise<s.UploadStatus>;
    /** Deletes the local file and thumbnail, and stops its upload. Unknown ids are fine. */
    discard(fileId: string): Promise<void>;
    /**
     * An address an `<img>` or `<audio>` of the page loads the local file
     * from: an object URL on the web, the shell's file URL natively. It stops
     * working once the file is discarded.
     */
    localUrl(fileId: string): Promise<string>;
  };

  /** Offline map packs (05 §4.6.6). */
  packs: {
    download(manifest: s.PackManifest): Promise<void>;
    status(mapVersionId: string): Promise<s.PackStatus>;
    remove(mapVersionId: string): Promise<void>;
    baseUrl(mapVersionId: string): Promise<string>;
    storage(): Promise<s.PackStorage>;
  };

  /** Native tab bar and back gesture (05 §1.4). */
  nav: Listenable<"nav"> & {
    setTabs(tabs: s.NativeTab[]): void;
    select(id: string): void;
    setTabBarHidden(hidden: boolean): void;
    /**
     * Android: the web layer did not take a back request (`back` or a
     * committed `backCommit`), so the app moves to the background.
     */
    exitApp(): void;
    /**
     * Android: whether the web layer would take a back request now (an open
     * overlay, or a screen or handler that wants it). The shell sends back
     * events only while this is `true`; otherwise it moves the app to the
     * background itself, without asking the page. (The system's own handling
     * would finish the activity, and the page and its route with it.) Starts
     * `false`. Send it again whenever the answer changes.
     */
    setBackHandled(handled: boolean): void;
  };

  /**
   * iOS: a native navigation stack with the one web view on top (05 §1.4).
   * A push: `cover` (a still of the screen stays behind), the router renders
   * the new route, then `push` slides a new screen in with the web view.
   * After a native pop (`didPop`) the router renders that route and sends
   * `uncover`. While back would be taken by the page (an open dialog, a form
   * that asks first), `setBackGuarded(true)` stops the swipe and the back
   * button sends `backRequested` instead of popping.
   */
  navstack: Listenable<"navstack"> & {
    /** Freezes the screen on top behind a still. */
    cover(): Promise<void>;
    /** Takes the still away and shows the web view. */
    uncover(): void;
    /** Pushes a screen with the web view in it. The one below keeps its still. */
    push(entry: s.NavStackEntry): Promise<void>;
    /** Puts a screen in place of the top one, without animation. */
    replace(entry: s.NavStackEntry): Promise<void>;
    /**
     * Replaces the whole stack. The last entry gets the web view. Screens
     * already in the stack at the same place and route keep their stills.
     */
    reset(entries: s.NavStackEntry[]): Promise<void>;
    /** Freezes the whole stack, bar included, behind a still. */
    freeze(): Promise<void>;
    thaw(): void;
    /** Takes a still of the web view as the screen at `index` (0 is the bottom). */
    capture(index: number): Promise<void>;
    /** Pops screens with the native animation. `didPop` follows. */
    pop(count: number): Promise<void>;
    /** Updates the bar of the top screen. */
    update(entry: s.NavStackEntry): void;
    setBackGuarded(guarded: boolean): void;
  };

  /** Native chrome. Text is rendered natively from message keys. */
  ui: {
    alert(alert: s.NativeAlert): Promise<string | null>;
    /** The index of the chosen action. `null` for a `cancel` action or a dismissal. */
    actionSheet(options: s.ActionSheetOptions): Promise<number | null>;
    menu(options: s.MenuOptions): Promise<string | null>;
    pickDateTime(
      options: s.PickDateTimeOptions,
    ): Promise<s.PickDateTimeOptions["value"] | null>;
    openSettings(kind: s.SettingsKind): void;
  };

  /** Always callable. Does nothing where the device can't vibrate. */
  haptics: {
    /** `intensity` scales the impact, 0 to 1. Without it, the style's own. */
    impact(style: s.HapticImpactStyle, intensity?: s.HapticIntensity): void;
    notify(kind: s.HapticNotifyKind): void;
    selection(): void;
  };

  /**
   * The native chrome follows the appearance setting: the window, status bar,
   * keyboard, native bars and background. The shell keeps it for the next
   * launch. The page follows the setting through its own styles.
   */
  appearance: { set(mode: s.AppearanceMode): void };

  share: { share(payload: s.SharePayload): Promise<s.ShareResult> };
  qr: { scan(): Promise<s.QrScanResult | null> };

  app: Listenable<"app"> & { keepAwake(on: boolean): void };

  liveUpdate: {
    current(): Promise<s.BundleInfo>;
    ready(): Promise<void>;
  };

  /** 05 §9.4. Native crash reports are uploaded by native code itself. */
  diagnostics: {
    lastSessionEnd(): Promise<s.SessionEnd>;
    webViewCrashes(): Promise<number>;
  };
}
