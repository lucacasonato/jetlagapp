// The app controller: builds what the screens share from `@jetlag/client` and
// `@jetlag/bridge` once, at boot (V2-17: views take props, the app owns the
// clients). Screens get it through `getApp()`.
import {
  type BridgeHello,
  createWebBridge,
  type JetlagBridge,
} from "@jetlag/bridge";
import {
  type ConnectionState,
  classifierFromRules,
  Connectivity,
  createHttpClient,
  type Durable,
  gameIntentSender,
  gameViewLoader,
  type HttpClient,
  LocalStore,
  openDurable,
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
import { createReporter } from "./errors.ts";
import { fetchedStations, type StationSource } from "./stations.ts";
import { reportProbe } from "./probe.ts";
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
  readonly http: HttpClient;
  readonly connectivity: Connectivity;
  readonly durable: Durable;
  readonly reporter: ErrorReporter;
  /** The WebSocket client. It connects when a game subscribes. */
  realtime(): RealtimeClient;
  /**
   * Whether a connection is expected: a game has started the socket and it
   * has not been stopped. Everywhere else a missing socket is not a loss.
   */
  connectionExpected(): boolean;
  onConnectionExpected(listener: (expected: boolean) => void): () => void;
  /**
   * The signed-in account's offline store: the outbox and one local copy per
   * game (05 §4.6.1). Opened on first use; throws when nobody is signed in.
   */
  store(): Promise<LocalStore>;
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

/** A socket that is open or on its way back (not idle, not ended). */
export function socketExpected(state: ConnectionState): boolean {
  return state.kind !== "idle" && state.kind !== "ended";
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
  if (native) {
    const started = await startNative({
      manifestUrl: `${base}/v1/app/bundle`,
      channel: config.channel,
    });
    // The shell did not answer hello: `ready()` was not called, so the plugin
    // rolls back to the built-in bundle by itself.
    if (started.bridge === null) throw started.boot;
    bridge = started.bridge;
  } else {
    bridge = createWebBridge();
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

  // Not awaited: the harness reads it from the api, the page does not need it.
  void reportProbe(base, platform);

  let realtime: RealtimeClient | undefined;
  const expectedListeners = new Set<(expected: boolean) => void>();
  const expected = (): boolean =>
    realtime !== undefined && socketExpected(realtime.state);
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
        const now = socketExpected(state);
        for (const listener of [...expectedListeners]) listener(now);
      });
    }
    return realtime;
  };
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
    http,
    connectivity,
    durable,
    reporter,
    realtime: realtimeClient,
    connectionExpected: expected,
    onConnectionExpected(listener) {
      expectedListeners.add(listener);
      return () => expectedListeners.delete(listener);
    },
    store,
    stations: fetchedStations({ base: `${base}/_maps` }),
    setRoute(pattern) {
      currentRoute = pattern;
    },
  };
}
