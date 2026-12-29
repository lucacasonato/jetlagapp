<!--
  The short takeover when a game day starts (03 §8.3): "Day 2 has started". It
  is shown when the server's `GameDayStarted` arrives, so every player sees the
  same moment. One action closes it.
-->
<script lang="ts">
  import FullScreenTakeover from "../flow/FullScreenTakeover.svelte";

  interface Props {
    open?: boolean;
    /** The day that started, from 1. */
    day: number;
    onClose?: (() => void) | undefined;
  }

  let { open = $bindable(true), day, onClose }: Props = $props();
</script>

<FullScreenTakeover
  bind:open
  kind="start"
  title={{ key: "game.day.started.title", params: { day } }}
  body={{ key: "game.day.started.body" }}
  actions={[{ label: { key: "game.day.started.close" }, onPress: onClose }]}
/>
