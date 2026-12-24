<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FullScreenTakeover from "./FullScreenTakeover.svelte";
  import TakeoverDemo from "./TakeoverDemo.svelte";

  const { Story } = defineMeta({
    title: "Flow/FullScreenTakeover",
    component: FullScreenTakeover,
    parameters: { status: "beta" },
  });
</script>

<!-- Closed, with the button that opens it. -->
<Story name="Trigger">
  {#snippet template()}
    <TakeoverDemo dismissible />
  {/snippet}
</Story>

<!-- A role change, open, with one action. The visual baseline. -->
<Story name="Role change">
  {#snippet template()}
    <TakeoverDemo initiallyOpen />
  {/snippet}
</Story>

<!-- The end of a game. -->
<Story name="Game over">
  {#snippet template()}
    <TakeoverDemo kind="gameOver" initiallyOpen />
  {/snippet}
</Story>

<!-- A pause: nothing to press, so it can be dismissed. -->
<Story name="Paused">
  {#snippet template()}
    <TakeoverDemo kind="pause" initiallyOpen dismissible />
  {/snippet}
</Story>
