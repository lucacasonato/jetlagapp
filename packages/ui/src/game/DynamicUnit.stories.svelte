<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { HIDING_ZONE_RADIUS } from "@jetlag/rules";
  import Stack from "../foundations/Stack.svelte";
  import DynamicUnit from "./DynamicUnit.svelte";

  const { Story } = defineMeta({
    title: "Game/DynamicUnit",
    component: DynamicUnit,
    parameters: { status: "beta" },
  });

  const radar = { imperial: { unit: "mi", value: 0.25 }, metric: { unit: "m", value: 500 } } as const;
</script>

<!-- The radar value: a quarter mile or 500 m, never converted. Switch the game units in the toolbar. "none" is outside a game: the locale picks. -->
<Story name="Radar">
  {#snippet template()}
    <DynamicUnit imperial={radar.imperial} metric={radar.metric} />
  {/snippet}
</Story>

<!-- The hiding-zone radius of each game size, from the rules. -->
<Story name="HidingZoneRadius">
  {#snippet template()}
    <Stack gap="200">
      {#each [HIDING_ZONE_RADIUS.S, HIDING_ZONE_RADIUS.M, HIDING_ZONE_RADIUS.L] as paired, index (index)}
        <DynamicUnit imperial={paired.imperial} metric={paired.metric} />
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- Outside a game, the rules reference can show both systems. -->
<Story name="ShowAlternate">
  {#snippet template()}
    <DynamicUnit imperial={radar.imperial} metric={radar.metric} showAlternate />
  {/snippet}
</Story>
