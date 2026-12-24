<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { navMessages } from "@jetlag/fixtures/messages";
  import Heading from "../foundations/Heading.svelte";
  import Inline from "../foundations/Inline.svelte";
  import { gameTabs, longTabs } from "./navdata.ts";
  import Sidebar from "./Sidebar.svelte";

  const { Story } = defineMeta({
    title: "Navigation/Sidebar",
    component: Sidebar,
    parameters: { status: "beta" },
  });
</script>

<!-- The full sidebar, with a header snippet. -->
<Story name="Default">
  {#snippet template()}
    <div class="stage">
      <Sidebar items={gameTabs()} value="chat" variant="full">
        {#snippet header()}
          <Heading msg={navMessages.title.settings} level={2} />
        {/snippet}
      </Sidebar>
    </div>
  {/snippet}
</Story>

<!-- The narrow rail, and both with long labels. -->
<Story name="Rail">
  {#snippet template()}
    <Inline gap="400" align="start">
      <div class="stage">
        <Sidebar items={gameTabs()} value="map" variant="rail" label={navMessages.tab.games} />
      </div>
      <div class="stage">
        <Sidebar items={longTabs()} value="me" variant="full" label={navMessages.tab.maps} />
      </div>
    </Inline>
  {/snippet}
</Story>

<style>
  .stage {
    display: flex;
    block-size: 26rem;
  }
</style>
