<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { navMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import ForcedStates from "../harness/ForcedStates.svelte";
  import { gameTabs, longTabs } from "./navdata.ts";
  import NavigationBar from "./NavigationBar.svelte";
  import TabBarDemo from "./TabBarDemo.svelte";

  const { Story } = defineMeta({
    title: "Navigation/NavigationBar",
    component: NavigationBar,
    parameters: { status: "beta" },
  });
</script>

<!-- The Material bottom bar. It is drawn on every platform. -->
<Story name="Default">
  {#snippet template()}
    <TabBarDemo kind="navigation" />
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="600">
      <NavigationBar items={gameTabs()} value="chat" label={navMessages.tab.games} />
      <NavigationBar items={gameTabs(false)} value="map" label={navMessages.tab.maps} />
      <NavigationBar items={longTabs()} value="me" label={navMessages.tab.profile} />
    </Stack>
  {/snippet}
</Story>

<!--
  Hover, press and keyboard focus, forced. The hover and the press (and the
  ripple on Android) are drawn on the pill behind the icon, the same shape as
  the selected indicator ("Map"). The focus ring is the whole item's.
-->
<Story name="States">
  {#snippet template()}
    <Stack gap="600">
      <ForcedStates forced={[{ target: "span.glyph", state: "hover", index: 1 }]}>
        <NavigationBar items={gameTabs()} value="map" label={navMessages.tab.games} />
      </ForcedStates>
      <ForcedStates forced={[{ target: "span.glyph", state: "press", index: 2 }]}>
        <NavigationBar items={gameTabs()} value="map" label={navMessages.tab.games} />
      </ForcedStates>
      <ForcedStates focus=".pressable" focusIndex={1}>
        <NavigationBar items={gameTabs()} value="map" label={navMessages.tab.games} />
      </ForcedStates>
    </Stack>
  {/snippet}
</Story>
