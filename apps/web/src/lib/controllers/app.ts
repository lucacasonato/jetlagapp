// The app controller: builds what the screens share from `@jetlag/client` and
// `@jetlag/bridge` once, at boot (V2-17: views take props, the app owns the
// clients). Screens get it through `getApp()`.
import {
  type BridgeHello,
  createWebBridge,
  type JetlagBridge,
} from "@jetlag/bridge";
import {
  BLOB_CACHE_PREFIX,
  BlobCache,
  type BlobCacheFactory,
  classifierFromRules,
  Connectivity,
  createHttpClient,
  createWorkerPowSolver,
  deleteBlobCaches,
  type Durable,
  feedIntentSender,
  gameIntentSender,
  gameViewLoader,
  type HttpClient,
  LocalStore,
  openDurable,
  powProver,
  RealtimeClient,
  startNative,
  withFeed,
} from "@jetlag/client";
import { intentClass } from "@jetlag/rules";
import type { ErrorReporter } from "@jetlag/client/errors";
import type { Haptics } from "@jetlag/ui";
import { apiBase, loadConfig, type RuntimeConfig } from "../config.ts";
import { pickLocale } from "../messages.ts";
import { Account } from "./account.ts";
import { AppearanceSetting, followAppearance } from "./appearance.ts";
import { hapticsFor, playOutcomes } from "./haptics.ts";
import { describeErrorsForNativeLog } from "./native-console.ts";
import { UnlockStore } from "./unlocks.ts";
import { ConnectionExpectation } from "./expectation.ts";
import { detectAvif } from "./image-support.ts";
import { MediaService } from "./media-service.ts";
import { createWebShell, type WebShell } from "./web-shell.ts";
import { createReporter } from "./errors.ts";
import { passkeysFor } from "./passkeys.ts";
import { Primers } from "./primers.ts";
import {
  accessedMaps,
  type MapSource,
  stationsOf,
  type StationSource,
} from "./stations.ts";
import { reportProbe } from "./probe.ts";
import { restoreSession, tokenStoreFor } from "./session.ts";
import { SignInFlow } from "./sign-in.ts";
import { StepUp } from "./step-up.ts";
import { socialFor, webSocial } from "./social.ts";
import { quietChannel, tabChannel, TabSync } from "./tab-sync.ts";
import { browserEnv, webBackend } from "./web-permissions.ts";
import {
  clientHeader,
  type ClientInfo,
  inNativeShell,
  installId,
  type Look,
  lookOfBrowser,
  type Platform,
  socketClient,
  socketUrl,
  storageOrUndefined,
} from "./identity.ts";

export type Chrome = "web" | "native";

/** The most the pictures kept on this device weigh, per account. */
const MEDIA_CACHE_BYTES = 150 * 1024 * 1024;

export interface App {
  readonly config: RuntimeConfig;
  /** The api origin the clients call. */
  readonly apiBase: string;
  readonly native: boolean;
  /**
   * Runs as an app: a native shell, or the web app opened from the home
   * screen. Interface text is then not selectable, as in a native app.
   */
  readonly installed: boolean;
  readonly platform: Platform;
  /** Which platform's look the components take. */
  readonly look: Look;
  /** `native`: the iOS shell draws the tab bar over the page (05 §1.4). */
  readonly chrome: Chrome;
  readonly locale: string;
  readonly bridge: JetlagBridge;
  /** The service worker's side of the page. `undefined` in the shells. */
  readonly shell: WebShell["updater"];
  readonly http: HttpClient;
  readonly connectivity: Connectivity;
  readonly durable: Durable;
  /** Files of messages: uploads and the addresses of what others sent. */
  readonly media: MediaService;
  readonly reporter: ErrorReporter;
  /** The signed-in user's profile. */
  readonly account: Account;
  /** What the account has unlocked, kept on the device (works offline). */
  readonly unlocks: UnlockStore;
  /** Light, dark or the system's (Preferences). */
  readonly appearance: AppearanceSetting;
  /** The shell's feedback generators; silent on the web. */
  readonly haptics: Haptics;
  /** Email code, passkeys, Apple and Google (SCR-01). */
  readonly signIn: SignInFlow;
  /** Sign-ins and sign-outs of the other tabs of this browser (web only). */
  readonly tabs: TabSync;
  /** A fresh passkey or email code for the actions that need one (05 §5.4). */
  readonly stepUp: StepUp;
  /** The permission primers: `primers.ask("notifications")` (03 §3.4). */
  readonly primers: Primers;
  /** The WebSocket client. It connects when a game subscribes. */
  realtime(): RealtimeClient;
  /**
   * Whether a connection is expected: a game screen is open and following a
   * game, and the account's socket is up or coming back. Everywhere else a
   * missing socket is not a loss, though the store keeps the socket running.
   */
  connectionExpected(): boolean;
  /** A game screen is open. Call the result when it closes. */
  followGame(): () => void;
  onConnectionExpected(listener: (expected: boolean) => void): () => void;
  /**
   * The signed-in account's offline store: the outbox and one local copy per
   * game (05 §4.6.1). Opened on first use; throws when nobody is signed in.
   */
  store(): Promise<LocalStore>;
  /** The map packs of the games' pinned versions. */
  readonly maps: MapSource;
  /** The official stations of a map version. */
  readonly stations: StationSource;
  /** What is set while a screen is open: the pattern the reports name. */
  setRoute(pattern: string | undefined): void;
}

let booted: Promise<App> | undefined;

/** Builds the app once. A second call returns the same one. */
export function boot(): Promise<App> {
  booted ??= build();
  return booted;
}

async function build(): Promise<App> {
  const config = await loadConfig();
  const native = inNativeShell();
  // The device console shows what an error says, not `{}`.
  if (native) describeErrorsForNativeLog();
  const base = apiBase(config, location.origin, native);
  const local = storageOrUndefined("localStorage");
  const locale = pickLocale(navigator.languages ?? [navigator.language]);

  let bridge: JetlagBridge;
  let shell: WebShell["updater"];
  if (native) {
    const started = await startNative({
      manifestUrl: `${base}/v1/app/bundle`,
    });
    // The shell did not answer hello: `ready()` was not called, so the plugin
    // rolls back to the built-in bundle by itself.
    if (started.bridge === null) throw started.boot;
    bridge = started.bridge;
  } else {
    const web = createWebShell({
      navigator,
      document,
      window,
      location,
      fetch: (input, init) => fetch(input, init),
      crypto,
      now: () => performance.now(),
      setInterval: (callback, ms) => setInterval(callback, ms),
      production: import.meta.env.PROD,
    });
    shell = web.updater;
    bridge = createWebBridge({ modules: web.modules });
  }
  const hello: BridgeHello = await bridge.hello();
  // The native chrome takes the appearance setting as soon as there is a
  // bridge. The shell applied its own copy before the first frame already.
  const appearance = new AppearanceSetting(local);
  followAppearance(bridge, appearance);
  const haptics = hapticsFor(bridge, native);

  const platform: Platform = native ? hello.platform : "web";
  const look: Look = native
    ? hello.platform
    : lookOfBrowser(navigator.userAgent, navigator.maxTouchPoints);
  const chrome: Chrome = native && look === "ios" &&
      bridge.capabilities.has("nav.v1")
    ? "native"
    : "web";
  const installed = native ||
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  const info: ClientInfo = {
    platform,
    bundleId: config.bundleId,
    os: native ? hello.osVersion : "web",
    locale,
  };

  const connectivity = new Connectivity();
  addEventListener("online", () => connectivity.setNetwork(true));
  addEventListener("offline", () => connectivity.setNetwork(false));
  connectivity.setNetwork(navigator.onLine);

  // The shells keep the session in the Keychain or Keystore. The web keeps
  // the access token in memory and the refresh token in a cookie.
  const storedSession = bridge.capabilities.has("secureStore.v1");
  const http = createHttpClient({
    baseUrl: base,
    tokens: tokenStoreFor(bridge),
    client: clientHeader(info),
    // The refresh cookie is sent on the web (same origin or the api's).
    credentials: native ? "omit" : "include",
    fetch: async (request) => {
      try {
        const response = await fetch(request);
        connectivity.noteContact();
        return response;
      } catch (error) {
        connectivity.noteNoAnswer();
        throw error;
      }
    },
  });

  const durable = await openDurable({ bridge });
  let currentRoute: string | undefined;
  const reporter = createReporter({
    apiBase: base,
    installId: installId(local),
    bundleId: config.bundleId,
    nativeBuild: native ? Number.parseInt(hello.nativeBuild, 10) || 0 : 0,
    platform,
    os: info.os,
    durable,
    route: () => currentRoute,
  });
  reporter.install({
    addEventListener: (type, listener) =>
      addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) =>
      removeEventListener(type, listener as EventListener),
  });

  // Whether the api could not be reached, so it is not known if there is a
  // session (the unlock badge waits for it). Only the web cookie path says so.
  let unreachable = false;
  // A shell without a secure store (an old binary) starts signed out.
  if (storedSession || !native) {
    unreachable = await restoreSession(http, { stored: storedSession });
  }

  const account = new Account(http.api);
  // The grants come from the device's store before any request, so the first
  // screen is right with no connection.
  const unlocks = new UnlockStore({ api: http.api, auth: http.auth, durable });
  await unlocks.prime({ unreachable });
  http.auth.onChange((state) => {
    if (state.kind === "signed_out") account.clear();
    void unlocks.session(state);
  });
  // One web view in the shells: there are no other tabs to tell.
  const tabs = new TabSync({
    channel: native ? quietChannel : tabChannel({
      broadcast: typeof BroadcastChannel === "function"
        ? (name) => new BroadcastChannel(name)
        : undefined,
      storage: local,
      window,
    }),
    auth: http.auth,
    leave: (path) => location.assign(path),
  });
  const prove = powProver(createWorkerPowSolver());
  const passkeys = passkeysFor(bridge, native);
  const signIn = new SignInFlow({
    api: http.api,
    prove,
    adopt: (wire) => http.auth.adopt(wire),
    signOut: () => http.signOut(),
    passkeys,
    social: socialFor(
      bridge,
      webSocial({
        config: config.social ?? {},
        redirectUri: `${location.origin}/auth/social/callback`,
        storage: storageOrUndefined("sessionStorage"),
        navigate: (url) => location.assign(url),
        now: () => Temporal.Now.instant(),
        randomState: () => crypto.randomUUID(),
      }),
    ),
    store: local,
    haptics,
    now: () => http.serverClock.now(),
    locale,
    signedIn: (arrival) => tabs.signedIn(arrival),
  });
  const stepUp = new StepUp({
    api: http.api,
    prove,
    passkeys,
    locale,
  });
  // TODO(NAT-06): in the shells the permission status and prompts come from the
  // bridge (`location.permissionStatus`, `push.permissionStatus`).
  const primers = new Primers(webBackend(browserEnv()), platform);
  // Builds for local and staging name a dev issuer (05 §17.4). They also let
  // the E2E suite open a primer, which no screen does until the lobby exists.
  if (config.social?.devIssuerUrl !== undefined) {
    (globalThis as { __jetlagDev?: unknown }).__jetlagDev = {
      askPrimer: (kind: Parameters<Primers["ask"]>[0]) => primers.ask(kind),
    };
  }

  // Not awaited: the harness reads it from the api, the page does not need it.
  void reportProbe(base, platform);

  let realtime: RealtimeClient | undefined;
  const expectation = new ConnectionExpectation();
  const realtimeClient = (): RealtimeClient => {
    if (realtime === undefined) {
      const created = new RealtimeClient({
        url: socketUrl(base),
        client: socketClient(info),
        http,
      });
      realtime = created;
      // The connection state follows the socket, and the banner follows it.
      created.onState((state) => {
        connectivity.setRealtime(state);
        expectation.socket(state);
      });
    }
    return realtime;
  };
  // What the feed has shown is kept on this device, by media id and name,
  // for this account only: an address ends within minutes, and the person
  // may be offline. IndexedDB is in the browsers and in both shells' web
  // views, which a service worker's Cache Storage is not.
  const mediaDatabases = (): BlobCacheFactory | undefined =>
    (globalThis as { indexedDB?: BlobCacheFactory }).indexedDB;
  const media = new MediaService({
    api: http.api.media,
    bridge: bridge.media,
    now: () => http.serverClock.now(),
    cache: async () => {
      const idb = mediaDatabases();
      const state = await http.auth.state();
      if (idb === undefined || state.kind !== "signed_in") return undefined;
      return await BlobCache.open({
        name: `${BLOB_CACHE_PREFIX}${state.userId}`,
        idb,
        limitBytes: MEDIA_CACHE_BYTES,
      }).catch(() => undefined);
    },
  });
  void detectAvif().then((supported) => media.supportAvif(supported));
  // Signing out, or another account signing in, leaves nothing of the first.
  let mediaOwner: string | undefined;
  void http.auth.state().then((state) => {
    mediaOwner ??= state.kind === "signed_in" ? state.userId : undefined;
  });
  http.auth.onChange((state) => {
    const owner = state.kind === "signed_in" ? state.userId : undefined;
    if (owner !== undefined && owner === mediaOwner) return;
    mediaOwner = owner;
    const idb = mediaDatabases();
    void media.forget().then(() =>
      owner === undefined && idb !== undefined
        ? deleteBlobCaches(idb)
        : undefined
    );
  });
  const maps = accessedMaps({
    access: (input) => http.api.mapVersions.access(input),
    apiBase: base,
    now: () => http.serverClock.now(),
  });
  let opened: Promise<LocalStore> | undefined;
  const store = (): Promise<LocalStore> =>
    opened ??= (async () => {
      const state = await http.auth.state();
      if (state.kind !== "signed_in") throw new Error("not signed in");
      const opening = await LocalStore.open({
        durable,
        owner: state.userId,
        serverClock: http.serverClock,
        connectivity,
        send: withFeed(
          gameIntentSender(http.api.games),
          feedIntentSender(http.api.games.feed, media),
        ),
        streamPage: (input) => http.api.games.streamPage(input),
        loadView: gameViewLoader(http.api.games),
        classify: classifierFromRules(intentClass),
        onTokens: (listener) => http.auth.onTokens(listener),
      });
      playOutcomes(opening.outbox, haptics);
      const socket = realtimeClient();
      opening.attach(socket);
      // It keeps one connection for the account; games subscribe on it.
      socket.start();
      return opening;
    })().catch((error: unknown) => {
      opened = undefined;
      throw error;
    });
  return {
    config,
    apiBase: base,
    native,
    installed,
    platform,
    look,
    chrome,
    locale,
    bridge,
    shell,
    http,
    connectivity,
    durable,
    media,
    reporter,
    account,
    unlocks,
    appearance,
    haptics,
    signIn,
    tabs,
    stepUp,
    primers,
    realtime: realtimeClient,
    connectionExpected: () => expectation.expected(),
    followGame: () => expectation.follow(),
    onConnectionExpected: (listener) => expectation.onChange(listener),
    store,
    maps,
    stations: stationsOf(maps),
    setRoute(pattern) {
      currentRoute = pattern;
    },
  };
}
