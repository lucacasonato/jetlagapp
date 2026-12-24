<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { navMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import { gameTabs, longTabs } from "./navdata.ts";
  import TabBar from "./TabBar.svelte";
  import TabBarDemo from "./TabBarDemo.svelte";

  const { Story } = defineMeta({
    title: "Navigation/TabBar",
    component: TabBar,
    parameters: { status: "beta" },
  });
</script>

<!-- The web bar. Switch the look to see the floating iOS capsule and the flat bar. -->
<Story name="Default">
  {#snippet template()}
    <TabBarDemo />
  {/snippet}
</Story>

<!--
  The iOS shell: a native bar floats over the web view. The web side draws
  nothing and keeps the room the bar covers. The labelled bar here is a
  simulation, and the button hides it to show the content following.
-->
<Story name="NativePlaceholder">
  {#snippet template()}
    <TabBarDemo chrome="native" />
  {/snippet}
</Story>

<!-- Badges, a selected tab, long labels and a count over 99. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="600">
      <TabBar items={gameTabs()} value="chat" label={navMessages.tab.games} />
      <TabBar items={gameTabs(false)} value="map" label={navMessages.tab.maps} />
      <TabBar items={longTabs()} value="me" label={navMessages.tab.profile} />
    </Stack>
  {/snippet}
</Story>
