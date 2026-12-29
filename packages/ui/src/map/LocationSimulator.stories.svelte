<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import LocationSimulatorDemo from "./LocationSimulatorDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/LocationSimulator",
    component: LocationSimulatorDemo,
    parameters: { status: "draft" },
  });
</script>

<!-- A test tool for local and staging builds. Alt/Option+L arms it, and a click on the map sets where you are. Pressing the keys again, or Esc, cancels, and Shift+Alt/Option+L goes back to the real position. A stand-in pad takes the place of the map, so the keys work where WebGL does not. -->
<Story name="Default">
  {#snippet template()}
    <LocationSimulatorDemo />
  {/snippet}
</Story>

<!-- The simulated position is on: the chip says so and the button stops it. -->
<Story name="Simulating">
  {#snippet template()}
    <LocationSimulatorDemo start={[7.42, 43.73]} />
  {/snippet}
</Story>

<!-- The same on the Monaco map: the click sets the position and the player moves there. -->
<Story name="OnTheMap">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <LocationSimulatorDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
