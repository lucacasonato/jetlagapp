<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import SearchOverlay from "./SearchOverlay.svelte";
  import SearchOverlayDemo from "./SearchOverlayDemo.svelte";

  const { Story } = defineMeta({
    title: "Overlays/SearchOverlay",
    component: SearchOverlay,
    parameters: { status: "beta" },
  });
</script>

<!-- The field-looking button that opens the search. The interaction tests start here. -->
<Story name="Trigger">
  {#snippet template()}
    <SearchOverlayDemo />
  {/snippet}
</Story>

<!-- Open with nothing typed: the nearest stations. -->
<Story name="Open">
  {#snippet template()}
    <SearchOverlayDemo initiallyOpen />
  {/snippet}
</Story>

<!-- Typing: the matches, the ones that start with the query first, and how many more there are. -->
<Story name="Results">
  {#snippet template()}
    <SearchOverlayDemo initiallyOpen initialQuery="zürich" />
  {/snippet}
</Story>

<!-- Nothing matches. -->
<Story name="No results">
  {#snippet template()}
    <SearchOverlayDemo initiallyOpen initialQuery="qqq" />
  {/snippet}
</Story>
