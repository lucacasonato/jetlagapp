<!--
  The Outbox screen (controller, 03 §9.3): the changes this device has not
  delivered, from the open game. "Retry all" is in the bar of the screen; retry
  and discard of one go to the game's outbox.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { ref } from "./screens.ts";
  import OutboxView from "../views/OutboxView.svelte";
  import Screen from "./Screen.svelte";

  const { app } = getAppContext();
  const runtime = getGameRuntime();

  // Reading the snapshot follows the game and its outbox.
  const items = $derived(
    runtime.snapshot.kind === "ready" ? runtime.feed.pending() : [],
  );

  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  const trailing = $derived(
    items.some((item) => item.state === "queued")
      ? [{
        id: "retry-all",
        icon: "feed.retry" as const,
        label: ref("feed.outbox.retryAll"),
        onPress: () => runtime.controller.retryNow(),
      }]
      : [],
  );
</script>

<Screen id="gameOutbox" {trailing}>
  <OutboxView
    {items}
    now={clock}
    onRetry={() => runtime.controller.retryNow()}
    onDiscard={(id) => void runtime.controller.cancel(id)}
  />
</Screen>
