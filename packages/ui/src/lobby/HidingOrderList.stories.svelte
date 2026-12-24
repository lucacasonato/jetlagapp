<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyRuns } from "../storydata-game.ts";
  import HidingOrderDemo from "./HidingOrderDemo.svelte";
  import HidingOrderList from "./HidingOrderList.svelte";

  const { Story } = defineMeta({
    title: "Lobby/HidingOrderList",
    component: HidingOrderList,
    parameters: { status: "beta" },
  });
</script>

<!-- Start the runs one by one. Each row is read as "Run 2 of 3, Nachteulen, hiding now". -->
<Story name="Interactive">
  {#snippet template()}
    <HidingOrderDemo />
  {/snippet}
</Story>

<!-- Every status, full and compact, and a run order that repeats the teams (two rotations). The visual baseline. -->
<Story name="Statuses">
  {#snippet template()}
    <Stack gap="600" align="stretch">
      <HidingOrderList runs={storyRuns(2, 5)} />
      <HidingOrderList runs={storyRuns(2, 5)} compact />
      <HidingOrderList runs={storyRuns(-1, 3)} />
    </Stack>
  {/snippet}
</Story>

<!-- Before the order is drawn. -->
<Story name="Empty">
  {#snippet template()}
    <HidingOrderList runs={[]} />
  {/snippet}
</Story>
