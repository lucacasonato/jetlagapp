<!--
  The Games tab (controller): reads the player's rooms, sorts them into
  sections and sends every press to the router. A live game is followed like
  the game shell follows it, so its card can say what the viewer is doing and
  show the run clock. Opening the tab again, or coming back to the window,
  reads the rooms again.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import GamesHomeView from "../views/GamesHomeView.svelte";
  import type { HomeView } from "../views/games-home.ts";
  import { getAppContext } from "./context.ts";
  import { GameController } from "./controllers/game.ts";
  import { takeNotice } from "./controllers/notices.ts";
  import type { MsgRef } from "@jetlag/i18n";
  import { createGateOf, homeViewOf, loadHome } from "./controllers/games-home.ts";
  import { LiveGames } from "./controllers/live-games.ts";
  import { roomCache } from "./controllers/room-cache.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();

  type State =
    | { readonly kind: "loading" }
    | { readonly kind: "ready"; readonly view: HomeView };

  let shown = $state.raw<State>({ kind: "loading" });
  let loading = false;
  // A note another screen left, such as "The host deleted Monaco."
  let notice = $state.raw<MsgRef | undefined>(takeNotice());
  // Counts the changes of the live games, so the card draws what they know.
  let seen = $state(0);

  const live = new LiveGames((gameId) =>
    new GameController({
      gameId,
      loadRoom: () => app.http.api.rooms.get({ roomId: gameId }),
      cache: roomCache(app.durable, gameId),
      store: () => app.store(),
      realtime: () => app.realtime(),
      stations: app.stations,
      now: () => app.http.serverClock.now(),
    })
  );
  live.onChange(() => (seen += 1));
  const facts = (id: string) => {
    void seen;
    return live.facts(id);
  };

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    try {
      // The rooms and the unlocks are read together. A failed read of the
      // unlocks keeps what the device has; with nothing kept, creating is
      // neither offered nor locked.
      const [rooms] = await Promise.allSettled([
        loadHome(app.http.api),
        app.unlocks.refresh(),
      ]);
      const create = createGateOf(app.unlocks.state());
      if (rooms.status === "rejected") {
        console.error(rooms.reason);
        // A list that is already on screen stays: it is out of date, not
        // gone. Otherwise the page says the games did not load, and still
        // offers what the unlocks allow.
        if (shown.kind !== "ready") {
          shown = {
            kind: "ready",
            view: { live: [], upcoming: [], past: [], create, failed: true },
          };
        }
        return;
      }
      const view = homeViewOf(rooms.value, {
        create,
        locale: app.locale,
        now: app.http.serverClock.now(),
        zone: Temporal.Now.timeZoneId(),
      });
      shown = { kind: "ready", view };
      live.follow(view.live.map((card) => card.id));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
    const visible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      live.dispose();
    };
  });
</script>

<Screen id="games">
  {#if shown.kind === "ready"}
    <GamesHomeView
      view={shown.view}
      {facts}
      onOpen={(href) => void goto(href)}
      onCreate={() => void goto("/rooms/new")}
      onJoin={() => void goto("/join")}
      onUnlock={() => void goto("/unlock")}
      onRetry={() => void load()}
      {notice}
      onDismissNotice={() => (notice = undefined)}
    />
  {:else}
    <div class="loading" data-testid="games-loading">
      <Stack gap="300" padding="400">
        <Skeleton shape="card" label={ref("games.home.loading")} />
        <Skeleton shape="card" />
      </Stack>
    </div>
  {/if}
</Screen>

<style>
  .loading {
    inline-size: 100%;
    max-inline-size: 45rem;
    margin-inline: auto;
  }
</style>
