// The app controller: builds what the screens share from `@jetlag/client` and
// `@jetlag/bridge` once, at boot (V2-17: views take props, the app owns the
// clients). Screens get it through `getApp()`.
import {
  type BridgeHello,
  createWebBridge,
  type JetlagBridge,
} from "@jetlag/bridge";
import {
  classifierFromRules,
  Connectivity,
  createHttpClient,
  createWorkerPowSolver,
  type Durable,
  gameIntentSender,
  gameViewLoader,
  type HttpClient,
  LocalStore,
  openDurable,
  powProver,
  RealtimeClient,
  startNative,
  systemLocalClock,
  systemRandom,
  uuidv7,
} from "@jetlag/client";
import { intentClass } from "@jetlag/rules";
import type { ErrorReporter } from "@jetlag/client/errors";
import { apiBase, loadConfig, type RuntimeConfig } from "../config.ts";
import { pickLocale } from "../messages.ts";
import { Account } from "./account.ts";
import { AppearanceSetting } from "./appearance.ts";
import { ConnectionExpectation } from "./expectation.ts";
import { createWebShell, type WebShell } from "./web-shell.ts";
import { createReporter } from "./errors.ts";
import { passkeysFor } from "./passkeys.ts";
import { Primers } from "./primers.ts";
import {
  fetchedMaps,
  type MapSource,
  stationsOf,
  type StationSource,
} from "./stations.ts";
import { reportProbe } from "./probe.ts";
import { SignInFlow } from "./sign-in.ts";
import { socialFor, webSocial } from "./social.ts";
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

export interface App {
  readonly config: RuntimeConfig;
  /** The api origin the clients call. */
  readonly apiBase: string;
  readonly native: boolean;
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
  readonly reporter: ErrorReporter;
  /** The signed-in user's profile. */
  readonly account: Account;
  /** Light, dark or the system's (Preferences). */
  readonly appearance: AppearanceSetting;
  /** Email code, passkeys, Apple and Google (SCR-01). */
  readonly signIn: SignInFlow;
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

const RESTORE_TIMEOUT_MS = 3000;

async function restoreWebSession(http: HttpClient): Promise<void> {
  if ((await http.auth.state()).kind === "signed_in") return;
  try {
    const wire = await http.api.auth.refresh({}, {
      context: {
        auth: "none",
        idempotencyKey: uuidv7(systemLocalClock, systemRandom),
      },
      // Boot does not wait for a server that is down (the client would retry
      // for several seconds). The page starts signed out.
      signal: AbortSignal.timeout(RESTORE_TIMEOUT_MS),
    });
    await http.auth.adopt(wire);
  } catch {
    // No cookie, an expired session or no connection: signed out for now.
  }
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

  const platform: Platform = native ? hello.platform : "web";
  const look: Look = native
    ? hello.platform
    : lookOfBrowser(navigator.userAgent, navigator.maxTouchPoints);
  const chrome: Chrome = native && look === "ios" &&
      bridge.capabilities.has("nav.v1")
    ? "native"
    : "web";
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

  const http = createHttpClient({
    baseUrl: base,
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
    // TODO(SCR-01): the shells keep the session in `bridge.secureStore`. Until
    // sign-in exists, a shell session lives in memory.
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

  if (!native) await restoreWebSession(http);

  const account = new Account(http.api);
  http.auth.onChange((state) => {
    if (state.kind === "signed_out") account.clear();
  });
  const signIn = new SignInFlow({
    api: http.api,
    prove: powProver(createWorkerPowSolver()),
    adopt: (wire) => http.auth.adopt(wire),
    signOut: () => http.signOut(),
    passkeys: passkeysFor(bridge, native),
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
    now: () => http.serverClock.now(),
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
  const maps = fetchedMaps({ base: `${base}/_maps` });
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
        send: gameIntentSender(http.api.games),
        streamPage: (input) => http.api.games.streamPage(input),
        loadView: gameViewLoader(http.api.games),
        classify: classifierFromRules(intentClass),
      });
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
    platform,
    look,
    chrome,
    locale,
    bridge,
    shell,
    http,
    connectivity,
    durable,
    reporter,
    account,
    appearance: new AppearanceSetting(local),
    signIn,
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
