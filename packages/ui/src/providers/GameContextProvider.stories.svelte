<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import type { TimeZoneId } from "@jetlag/time";
  import GameContextDemo from "./GameContextDemo.svelte";
  import GameContextProvider from "./GameContextProvider.svelte";
  import Stack from "../foundations/Stack.svelte";

  const { Story } = defineMeta({
    title: "Providers/GameContextProvider",
    component: GameContextProvider,
    parameters: { status: "beta" },
  });

  const ZURICH = "Europe/Zurich" as TimeZoneId;
  const LOS_ANGELES = "America/Los_Angeles" as TimeZoneId;
  const TOKYO = "Asia/Tokyo" as TimeZoneId;
</script>

<!--
  Four games side by side, each with its own unit system and time zone. Each
  provider overrides the toolbar's game settings for its part of the tree.
-->
<Story name="Units and time zones">
  {#snippet template()}
    <Stack gap="300">
      <GameContextDemo units="metric" timeZone={ZURICH} />
      <GameContextDemo units="imperial" timeZone={LOS_ANGELES} />
      <GameContextDemo units="metric" timeZone={TOKYO} />
      <GameContextDemo units="imperial" timeZone={ZURICH} />
    </Stack>
  {/snippet}
</Story>
