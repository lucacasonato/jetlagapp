<!--
  The game shell (controller, 03 §1.1): four in-game tabs, the role banner and
  the active strip above the content. It opens the game through the game
  controller and shares it with the screens below. The third tab is Hand,
  Questions or Next run by role and phase; until the game has loaded it is the
  one the route names, else Questions. Leaving the shell never leaves the game.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import {
    ActiveStrip,
    AppShell,
    BackHandler,
    GameContextProvider,
    GameDayTimer,
    getMessagesContext,
    type NavItem,
    RoleBanner,
    StackHost,
    ThemeProvider,
    UiMessagesProvider,
  } from "@jetlag/ui";
  import { onMount, type Snippet } from "svelte";
  import Boundary from "./Boundary.svelte";
  import NativeTabs from "./NativeTabs.svelte";
  import { getAppContext } from "./context.ts";
  import EndOfRun from "./EndOfRun.svelte";
  import { createEliminationService } from "@jetlag/client";
  import { deviceLocation } from "./controllers/device-location.ts";
  import { CorrectionDesk } from "./controllers/correction-desk.ts";
  import { CurseDesk } from "./controllers/curse-desk.ts";
  import { annotationCache } from "./controllers/annotation-cache.ts";
  import { AnnotationController } from "./controllers/annotations.ts";
  import { GameController } from "./controllers/game.ts";
  import { tabBack } from "./controllers/tab-back.ts";
  import { GameMapController } from "./controllers/game-map.ts";
  import { createFeedController } from "./controllers/feed-setup.ts";
  import { unreadTotal } from "./controllers/feed-model.ts";
  import { PhotoUploads } from "./controllers/photo-uploads.ts";
  import { browserReminder } from "./controllers/redact-setup.ts";
  import { roomCache } from "./controllers/room-cache.ts";
  import { GameRuntime, setGameRuntime } from "./game-runtime.ts";
  import {
    fill,
    gameTabs,
    ref,
    originOf,
    questionPath,
    screenForRoute,
    tabOf,
    type ThirdTab,
    thirdTabOf,
  } from "./screens.ts";
  import CastOverlay from "./CastOverlay.svelte";
  import CorrectionOverlay from "./CorrectionOverlay.svelte";
  import CursePrompt from "./CursePrompt.svelte";
  import DeckPrompt from "./DeckPrompt.svelte";
  import HandOverlays from "./HandOverlays.svelte";
  import LongShotPrompt from "./LongShotPrompt.svelte";
  import PauseRest from "./PauseRest.svelte";
  import { stoppedKey, timersOf } from "./controllers/multi-day-model.ts";
  import StationPrompt from "./StationPrompt.svelte";
  import GameStateFrame from "../views/GameStateFrame.svelte";

  interface Props {
    gameId: string;
    children: Snippet;
  }

  const { gameId, children }: Props = $props();

  const { app } = getAppContext();
  const messages = getMessagesContext();

  // The shell is made again for another game (the layout keys it by id).
  // svelte-ignore state_referenced_locally
  const game = new GameController({
    gameId,
    loadRoom: () => app.http.api.rooms.get({ roomId: gameId }),
    cache: roomCache(app.durable, gameId),
    store: () => app.store(),
    realtime: () => app.realtime(),
    stations: app.stations,
    now: () => app.http.serverClock.now(),
    unnamed: (number) => messages.resolve(ref("game.player.unnamed", { number })),
  });
  const reminder = browserReminder();
  // svelte-ignore state_referenced_locally
  const annotations = new AnnotationController({
    gameId,
    game,
    feed: () => game.annotationFeed(),
    list: (input) => app.http.api.games.annotations.list(input),
    receipts: app.annotationReceipts,
    cache: annotationCache(app.durable, gameId),
  });
  // svelte-ignore state_referenced_locally
  const runtime = new GameRuntime(
    game,
    createFeedController(app, game, () => void goto(fill("/games/:gameId", { gameId })), reminder),
    new PhotoUploads(app.http.api),
    reminder,
    new GameMapController({
      game,
      maps: app.maps,
      elimination: () => createEliminationService(),
      location: deviceLocation(app),
      manual: {
        constraints: () => {
          const now = annotations.snapshot();
          return now.kind === "ready" ? now.constraints : [];
        },
        onChange: (listener) => annotations.onChange(listener),
      },
    }),
    new CurseDesk({
      game,
      bridge: app.bridge.media,
      media: app.media,
      connectivity: app.connectivity,
    }),
    new CorrectionDesk({ game, connectivity: app.connectivity }),
    annotations,
  );

  setGameRuntime(runtime);

  onMount(() => {
    // Only while a game is open does a lost connection matter to the banner.
    const unfollow = app.followGame();
    void runtime.controller.start();
    runtime.feed.start();
    runtime.map.start();
    runtime.annotations.start();
    // A made-up position (local and staging) goes to the server too, which
    // reads positions for the end game, the tracker and the hider's anchor.
    let batch = 0;
    const stopUplink = import.meta.env.JETLAG_SIMULATED_LOCATION === "1"
      ? app.simulatedLocation?.uplink({
        now: () => app.http.serverClock.now(),
        send: (fix) =>
          app.http.api.games.uploadLocations({
            gameId,
            batchSeq: batch++,
            fixes: [{
              at: fix.at.toString({ fractionalSecondDigits: 3 }),
              lat: fix.lat,
              lng: fix.lon,
              acc: fix.accuracyM,
              src: "fg",
              sim: true,
            }],
          }),
      })
      : undefined;
    return () => {
      stopUplink?.();
      unfollow();
      runtime.dispose();
    };
  });

  const snapshot = $derived(runtime.snapshot);
  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);
  const screen = $derived(screenForRoute(page.route.id));
  // A question stays on the tab it was opened over (03 §1.1).
  const origin = $derived(originOf(page.url.searchParams));
  const selected = $derived(tabOf(screen, page.url.searchParams));

  let remembered = $state<ThirdTab>("questions");
  const named = $derived(origin === undefined ? thirdTabOf(screen) : undefined);
  $effect(() => {
    if (named !== undefined) remembered = named;
  });
  // The Feed tab reads messages only while it is the tab on screen, and each
  // time it comes back it starts a new visit (see `FeedController.setActive`).
  $effect(() => runtime.feed.setActive(selected === "feed"));
  const third = $derived<ThirdTab>(ready?.model.third ?? named ?? remembered);
  const tabs = $derived(gameTabs(third));
  // The Feed tab counts what the viewer has not read.
  const unread = $derived(
    ready === undefined ? 0 : unreadTotal(ready.state, ready.facts.viewer),
  );
  const nav = $derived<NavItem[]>(
    tabs.map((tab) => ({
      id: tab.id,
      icon: tab.icon,
      label: tab.title,
      ...(tab.id === "feed" && unread > 0 ? { badge: unread } : {}),
    })),
  );

  const nativeNav = $derived<NavItem[]>(
    tabs.map((tab) => ({ id: tab.id, icon: tab.icon, label: tab.native })),
  );

  function open(id: string): void {
    const tab = tabs.find((candidate) => candidate.id === id);
    if (tab !== undefined) void goto(fill(tab.path, page.params));
  }

  // Android back from Feed, the third tab or Game goes to the Map, then leaves.
  // Only where the shell sends back requests (see the app layout).
  // svelte-ignore state_referenced_locally
  const androidBack = app.bridge.capabilities.has("nav.back.v1");
  const toFirst = tabBack(
    () => selected,
    () => tabs[0]?.id,
    () => {
      const first = tabs[0];
      if (first !== undefined) {
        void goto(fill(first.path, page.params), { replaceState: true });
      }
    },
  );

  function select(id: string): void {
    // A question and a curse open their pages; the other items have no detail yet.
    const item = ready?.strip.find((candidate) => candidate.id === id);
    if (item?.kind === "question") {
      const from = selected === "map" || selected === "feed"
        ? selected
        : undefined;
      void goto(questionPath(page.params, id, from));
    } else if (item?.kind === "curse") {
      void goto(fill("/games/:gameId/curses/:curseId", {
        ...page.params,
        curseId: id.replace(/^curse-/, ""),
      }));
    }
    // The traps are listed in the Game tab, with what each is worth now.
    if (item?.kind === "timeTraps") {
      void goto(fill("/games/:gameId/score", page.params));
    }
    if (item?.kind === "correction") {
      void goto(fill("/games/:gameId/corrections", page.params));
    }
    // The pause or the rest opens again over the tab.
    if (item?.kind === "freeze" && ready !== undefined) {
      const key = stoppedKey(ready.state.game);
      if (key !== undefined) runtime.takeovers.open(key);
    }
  }

  // The day timer joins the strip in the last half hour of a day, and the hard
  // out in its last two hours (03 §8.1, §8.5).
  const chips = $derived(
    ready === undefined || ready.ended
      ? []
      : timersOf(ready.state.game, ready.facts, runtime.now).chips,
  );

  const role = $derived(ready?.model.role);
  // Once the game is over nobody is hiding or seeking any more.
  const themeRole = $derived(
    ready?.ended === true
      ? "neutral"
      : role === "hider"
      ? "hider"
      : role === "seeker"
      ? "seeker"
      : "neutral",
  );
</script>

<!-- Once the game is over there is no strip: the shell then leaves the top
     inset to the screens, which would otherwise scroll under the status bar. -->
{#snippet strip()}
  {#if ready !== undefined && !ready.ended}
    <RoleBanner
      role={ready.model.role}
      phase={ready.model.banner}
      runIndex={ready.model.run === undefined
      ? undefined
      : ready.model.run.index + 1}
      runCount={ready.model.run?.count}
      announceEndGame={ready.facts.settings.announceEndGameToSeekers}
    />
    <!-- The question's own page says what the strip would. -->
    {#if screen?.id !== "gameQuestion"}
      <ActiveStrip items={ready.strip} onSelect={select} />
    {/if}
    {#if chips.length > 0}
      <div class="chips" data-testid="day-chips">
        {#each chips as chip (chip.kind)}
          <GameDayTimer
            day={chip.day}
            endsAt={chip.endsAt}
            kind={chip.kind}
            variant="chip"
          />
        {/each}
      </div>
    {/if}
  {/if}
{/snippet}

{#snippet content()}
  <StackHost>
    <Boundary>
      {#if snapshot.kind === "loading"}
        <GameStateFrame state="loading" />
      {:else if snapshot.kind === "failed"}
        <GameStateFrame
          state={snapshot.reason === "network" ? "failed" : "notMember"}
          onRetry={() => void runtime.controller.start()}
          onExit={() => void goto("/")}
        />
      {:else}
        {@render children()}
        <HandOverlays />
        <CastOverlay />
        <CorrectionOverlay />
        <StationPrompt />
        <CursePrompt />
        <DeckPrompt />
        <LongShotPrompt />
        <!-- Last, so a pause or a rest is drawn over a blocking curse. -->
        <PauseRest />
      {/if}
    </Boundary>
  </StackHost>
  <!-- Outside the host: a node after a screen would hide it (StackHost). -->
  <EndOfRun />
{/snippet}

{#snippet shell()}
  <BackHandler fallback enabled={androidBack && toFirst.wants()} onBack={() => toFirst.back()} />
  <NativeTabs
    items={nativeNav}
    value={selected}
    onSelect={open}
    onReselect={open}
  />
  <AppShell
    {nav}
    value={selected}
    variant="game"
    chrome={app.chrome}
    navLabel={ref("a11y.nav.game")}
    activeStripSlot={ready === undefined || ready.ended ? undefined : strip}
    {content}
    onChange={open}
    onReselect={open}
  />
{/snippet}

<ThemeProvider role={themeRole} look={app.look} locale={app.locale} fill>
  {#if ready === undefined}
    <UiMessagesProvider>{@render shell()}</UiMessagesProvider>
  {:else}
    <GameContextProvider
      units={ready.facts.settings.units}
      timeZone={ready.facts.settings.timeZone}
      size={ready.facts.settings.size}
      expansion={ready.facts.settings.expansion}
      mapVersion={ready.facts.mapVersionId}
      viewerRole={ready.model.role}
    >
      <UiMessagesProvider>{@render shell()}</UiMessagesProvider>
    </GameContextProvider>
  {/if}
</ThemeProvider>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    padding: var(--wp-space-100) var(--wp-space-300);
    background: var(--wp-sys-surface-sunken);
    border-block-end: var(--wp-border-frame-chip) solid
      var(--wp-sys-border-default);
  }
</style>
