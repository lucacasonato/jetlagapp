<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ControlsDemo from "./ControlsDemo.svelte";
  import MapControls from "./MapControls.svelte";

  const { Story } = defineMeta({
    title: "Map/MapControls",
    component: MapControls,
    parameters: { status: "beta" },
  });
</script>

<!-- Each look places the buttons as its own maps do: iOS has no zoom buttons and a group at the top, Android has round buttons at the bottom end, the web has zoom and a group at the top. The map here is a stand-in. -->
<Story name="Default">
  {#snippet template()}
    <ControlsDemo />
  {/snippet}
</Story>

<!-- Pressing the location button follows the player: it stays pressed and shows a filled dot. -->
<Story name="Following">
  {#snippet template()}
    <ControlsDemo following />
  {/snippet}
</Story>

<!-- Without a location fix the button is disabled and says why when focused or pressed. -->
<Story name="NoFix">
  {#snippet template()}
    <ControlsDemo noFix />
  {/snippet}
</Story>

<!-- The map is turned: the compass points at north and a press turns the map back. On iOS and Android it shows only then. -->
<Story name="Rotated">
  {#snippet template()}
    <ControlsDemo bearing={50} />
  {/snippet}
</Story>
