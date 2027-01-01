<!--
  The root of a running app (controller): the providers of the design system,
  the clients' state as props for the banner and the clock, and the router
  wiring for browser back. Everything below it reads the app from context.
-->
<script lang="ts">
  import { afterNavigate, beforeNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import { systemLocalClock, systemTimers } from "@jetlag/client";
  import {
    Announcer,
    ClockProvider,
    connectNativeBack,
    ConnectionStatusBanner,
    FullScreenOverlays,
    GhostTrail,
    handleBack,
    setFullScreenOverlays,
    setGhostSource,
    setHapticsContext,
    setNativeStack,
    subscribeBackWanted,
    ThemeProvider,
    UiMessagesProvider,
    watchKeyboardInset,
  } from "@jetlag/ui";
  import { onMount, type Snippet } from "svelte";
  import type { UnitSystem } from "@jetlag/rules";
  import type { App } from "./controllers/app.ts";
  import { historyIndex } from "./controllers/history-index.ts";
  import { tapDestination } from "./controllers/notification-taps.ts";
  import { FocusGate } from "./controllers/focus-gate.ts";
  import { connectFullScreenTabBar } from "./controllers/full-screen.ts";
  import { NativeStack } from "./controllers/native-stack.ts";
  import { RouterBack } from "./controllers/router-back.ts";
  import { leaveWhenSessionEnds } from "./controllers/session.ts";
  import { signingOut } from "./controllers/sign-out.ts";
  import { isUnsent } from "./controllers/unsent.ts";
  import { screenForRoute } from "./screens.ts";
  import {
    BannerGrace,
    bannerShown,
    bannerState,
    type BannerState,
    connectedState,
  } from "./controllers/banner.ts";
  import { onForeground } from "./controllers/shell-notifications.ts";
  import { setAppContext } from "./context.ts";
  import { catalog } from "./messages.ts";
  import PrimerHost from "./PrimerHost.svelte";

  interface Props {
    app: App;
    children: Snippet;
  }

  const { app, children }: Props = $props();

  // svelte-ignore state_referenced_locally
  let sync = $state(app.connectivity.state());
  // svelte-ignore state_referenced_locally
  let offset = $state(app.http.serverClock.offset());
  // svelte-ignore state_referenced_locally
  let expected = $state(app.connectionExpected());
  // Whether the connection has worked since it was expected (`bannerState`).
  // svelte-ignore state_referenced_locally
  let connected = $state(connectedState(sync));
  // What the banner shows: a lost connection waits out a grace first.
  let shown = $state<BannerState>("online");
  const grace = new BannerGrace({
    local: systemLocalClock,
    timers: systemTimers,
    visible: () => document.visibilityState === "visible",
    onChange: (next) => (shown = next),
  });
  $effect(() => grace.set(bannerState(sync, connected)));
  // svelte-ignore state_referenced_locally
  let appearance = $state(app.appearance.value);
  // The iOS shell's native navigation stack, when the shell offers it.
  // svelte-ignore state_referenced_locally
  const useNativeStack = app.bridge.capabilities.has("navstack.v1");
  setNativeStack(useNativeStack);
  let nativeStack: NativeStack | undefined;
  const back = new RouterBack({
    back: () => history.back(),
    replace: (path) => void goto(path, { replaceState: true }),
    handleBack,
    nativePop: () => nativeStack?.pop() ?? false,
  });
  if (useNativeStack) {
    nativeStack = new NativeStack({
      // svelte-ignore state_referenced_locally
      bridge: app.bridge,
      focus: new FocusGate(HTMLElement.prototype),
      handleBack,
      subscribeBackWanted,
      replace: (path) => goto(path, { replaceState: true }),
      go: (delta) => history.go(delta),
      skipNextBack: () => back.skipNext(),
      painted: () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        ),
      historyIndex: () => historyIndex(history.state),
    });
  }
  // svelte-ignore state_referenced_locally
  setAppContext({ app, back, nativeStack });
  // Components play feedback through the shell (05 §1.7); silent on the web.
  // svelte-ignore state_referenced_locally
  setHapticsContext(app.haptics);
  // The full-screen overlays (a pause, a rest, the end of a game, the photo
  // viewer) register here; the bars give way while one is open.
  const fullScreen = new FullScreenOverlays();
  setFullScreenOverlays(fullScreen);

  beforeNavigate((navigation) => back.beforeNavigate(navigation));
  // Every navigation leaves the screen behind as a copy, kept per history
  // entry, so a swipe back has the screen it really returns to below the one it
  // drags away (the router mounts one at a time). A screen reached across
  // layouts or tabs is no different: back goes to the entry before it.
  const ghosts = new GhostTrail();
  setGhostSource(() => ghosts.below());
  beforeNavigate((navigation) => {
    // The native stack keeps stills of its own.
    if (useNativeStack) return;
    if (["link", "goto", "popstate"].includes(navigation.type)) {
      ghosts.leaving();
    }
  });
  beforeNavigate((navigation) => nativeStack?.beforeNavigate(navigation));
  afterNavigate((navigation) => {
    back.afterNavigate(navigation);
    if (!useNativeStack) {
      ghosts.arrived(
        historyIndex(history.state),
        navigation.type === "popstate",
      );
    }
    void nativeStack?.afterNavigate(navigation);
  });

  // Which account the screens below were made for. Another account taking the
  // session starts them again, so none keeps what the last one read.
  let account = $state(0);

  // Distances and areas outside a game: the account's units preference
  // (Settings), else the device's measurement system (en-GB is metric).
  // svelte-ignore state_referenced_locally
  let units = $state<UnitSystem>(app.account.units ?? app.deviceUnits);

  /** The keyboard's height measured in the page; the iOS shell sets its own. */
  let keyboard = $state<number | undefined>(undefined);

  onMount(() => {
    const stops = [
      // Screens lay out above the keyboard; the page never scrolls for it.
      watchKeyboardInset((inset) => (keyboard = inset)),
      // The native tab bar goes while a full-screen overlay is open.
      connectFullScreenTabBar(fullScreen, app.bridge),
      app.connectivity.onChange((next) => {
        sync = next;
        if (connectedState(next)) connected = true;
      }),
      app.onConnectionExpected((next) => {
        expected = next;
        if (!next) connected = connectedState(sync);
      }),
      app.appearance.onChange((next) => (appearance = next)),
      // The copies of the screens of an account that left are not shown to
      // the next one, and the screens of an account that was replaced start
      // again. A sign-out leaves by navigation, so nothing restarts for it.
      app.scope.onSwitch((change) => {
        ghosts.clear();
        if (change.to !== null) {
          account = change.epoch;
          // The new account's units preference.
          void app.account.profile().catch(() => {});
        }
      }),
      app.account.onUnits((next) => (units = next ?? app.deviceUnits)),
      app.http.serverClock.onChange(() => {
        offset = app.http.serverClock.offset();
      }),
      // A session the server ended (a refused refresh) lands on Welcome.
      leaveWhenSessionEnds(
        app.http.auth,
        // A sign-out on purpose goes to Welcome itself, by a full load.
        () => !signingOut() && screenForRoute(page.route.id)?.auth === true,
        (path) => goto(path, { replaceState: true }),
      ),
    ];
    // Someone signed in already: read their units preference.
    if (app.scope.identity() !== null) void app.account.profile().catch(() => {});
    // The app seen again (a tab, or a native shell in the foreground: the web
    // view tells its page the same way) gives the connection its grace again.
    const resumed = () => {
      if (document.visibilityState === "visible") grace.resumed();
    };
    document.addEventListener("visibilitychange", resumed);
    stops.push(() => {
      document.removeEventListener("visibilitychange", resumed);
      grace.stop();
    });
    // Notifications turned on in the system settings: the server gets the
    // token when the app comes back to the front.
    if (app.pushSync !== undefined) {
      const sync = app.pushSync;
      stops.push(onForeground({ window, document }, () => void sync.sync()));
    }
    // Android: the shell sends back requests to the back chain, and leaves the
    // app for what the chain does not take (`connectNativeBack`).
    const stopBack = connectNativeBack(app.bridge);
    if (stopBack !== null) stops.push(stopBack);
    // A tapped notification opens its route (03 §1.4, §7.1). On the web the
    // service worker reports taps when a window is already open, and opens a
    // closed app at the route. The shells report taps over the bridge, a cold
    // start included.
    if (app.bridge.capabilities.has("push.events.v1")) {
      const tap = app.bridge.push.addListener("tap", (event) => {
        const route = tapDestination(event);
        if (route !== null) void goto(route);
      });
      stops.push(() => tap.remove());
    }
    // The offset the time components add to the device clock. A failure leaves
    // it at zero, and the connection state shows why.
    void app.http.syncClock().catch(() => {});
    return () => stops.forEach((stop) => stop());
  });

  // The changes this device has not delivered. The markers (read, played) do
  // not count: nobody waits for them.
  let pending = $state(0);
  let urgent = $state(false);
  let outboxGame = $state<string | null>(null);
  let watching = false;
  $effect(() => {
    // The store belongs to a game being open (it starts the account's socket).
    if (page.params["gameId"] === undefined || watching) return;
    watching = true;
    app.store().then((store) => {
      const update = () => {
        const waiting = store.outbox.pending().filter(isUnsent);
        pending = waiting.length;
        outboxGame = waiting[0]?.game ?? null;
        const now = app.http.serverClock.now();
        urgent = waiting.some((r) =>
          r.deadline !== undefined &&
          Temporal.Instant.compare(Temporal.Instant.from(r.deadline), now) > 0
        );
      };
      update();
      store.outbox.onChange(update);
    }).catch(() => {
      watching = false;
    });
  });

  function openOutbox(): void {
    const game = page.params["gameId"] ?? outboxGame;
    if (game !== null && game !== undefined) {
      void goto(`/games/${game}/outbox`);
    }
  }
  const showBanner = $derived(bannerShown(expected, pending));
  // No connection expected is not offline: countdowns keep their plain form,
  // as they do during the banner's grace.
  const online = $derived(!showBanner || shown === "online");
  // While the banner shows it covers the status bar, so the screen below
  // starts at zero instead of padding for the same inset again.
  let covering = $state(false);
</script>

<ThemeProvider
  look={app.look}
  locale={app.locale}
  theme={appearance}
  installed={app.installed}
  fill
>
  <UiMessagesProvider {catalog} {units}>
    <Announcer>
      <ClockProvider {offset} {online}>
        {#if showBanner}
          <ConnectionStatusBanner
            bind:covering
            state={shown}
            pendingCount={pending}
            urgentPending={urgent}
            onOpenOutbox={pending > 0 ? openOutbox : undefined}
            retryAt={sync.kind === "server_unavailable"
              ? sync.expectedBack
              : undefined}
          />
        {/if}
        <div
          class="screen"
          data-covered={covering || undefined}
          data-keyboard-measured={keyboard !== undefined || undefined}
          style:--keyboard-measured={keyboard}
        >
          {#key account}
            {@render children()}
          {/key}
        </div>
        <PrimerHost />
      </ClockProvider>
    </Announcer>
  </UiMessagesProvider>
</ThemeProvider>

<style>
  /* The banner above has taken the top inset. */
  .screen[data-covered] {
    --wp-inset-top: 0px;
  }

  /* Measured in the page (`watchKeyboardInset`), in CSS pixels. */
  .screen[data-keyboard-measured] {
    --wp-keyboard-inset: calc(var(--keyboard-measured) * 1px);
  }

  .screen {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-block-size: 0;
  }
</style>
