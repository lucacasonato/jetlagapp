<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import PauseControl from "./PauseControl.svelte";
  import PauseControlDemo from "./PauseControlDemo.svelte";

  const { Story } = defineMeta({
    title: "Pause/PauseControl",
    component: PauseControl,
    parameters: { status: "beta" },
  });
</script>

<!-- The Game tab button. It opens the sheet: a reason, a note, "Pause now". -->
<Story name="Idle">
  {#snippet template()}
    <PauseControlDemo />
  {/snippet}
</Story>

<!-- A pause that did not reach the server: the game is still running, so the notice says so and sends the player to the others. -->
<Story name="Not delivered">
  {#snippet template()}
    <PauseControlDemo offline />
  {/snippet}
</Story>

<!-- The server refused the pause. -->
<Story name="Refused">
  {#snippet template()}
    <PauseControl status="rejected" onPause={() => {}} />
  {/snippet}
</Story>
