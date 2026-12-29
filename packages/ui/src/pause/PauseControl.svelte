<!--
  The pause control of the Game tab (03 §8.4): "Pause game" with its sheet.
  A pause that the server has not received is not a pause: the game is still
  running, so the button gives way to a red notice that says so and tells the
  player to reach the others another way. This is the one place the app sends
  people to another channel, because safety matters more than the app.

  A view: `status` comes from the controller (the outbox record of the pause).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Stack from "../foundations/Stack.svelte";
  import PauseSheet from "./PauseSheet.svelte";
  import type { GamePauseReason } from "./pause.ts";

  interface Props {
    /** Nothing sent, sent and waiting for the server, refused, or waiting too long (`notDelivered`). */
    status?: "idle" | "sending" | "notDelivered" | "rejected";
    onPause: (reason: GamePauseReason, note: string | undefined) => void;
    onRetry?: (() => void) | undefined;
  }

  const { status = "idle", onPause, onRetry }: Props = $props();

  let open = $state(false);
</script>

<div data-testid="pause-control" data-status={status}>
  {#if status === "notDelivered"}
    <Banner
      tone="danger"
      urgent
      title={{ key: "game.pause.notDelivered.title" }}
      body={{ key: "game.pause.notDelivered.body" }}
      actions={onRetry === undefined ? [] : [{ label: { key: "game.pause.notDelivered.retry" }, onPress: onRetry }]}
    />
  {:else}
    <Stack gap="200">
      <Button label={{ key: "game.pause.open" }} variant="secondary" size="lg" fullWidth icon="time.pause" onPress={() => (open = true)} />
      {#if status === "rejected"}
        <Banner tone="warning" title={{ key: "game.pause.rejected" }} />
      {/if}
    </Stack>
  {/if}
  <PauseSheet bind:open sending={status === "sending"} {onPause} />
</div>
