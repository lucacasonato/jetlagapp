<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AppShell from "./AppShell.svelte";
  import ModalOverBarsDemo from "./ModalOverBarsDemo.svelte";

  const { Story } = defineMeta({
    title: "Navigation/ModalOverBars",
    component: AppShell,
    parameters: { status: "beta" },
  });
</script>

<!-- The map's layer list as a sheet, open over the game tabs. Modal layers cover the bottom bar: the tab bar is out of the picture and the last row is reachable. -->
<Story name="Layers sheet">
  {#snippet template()}
    <ModalOverBarsDemo kind="layers" />
  {/snippet}
</Story>

<!-- The same under the iOS shell, where the tab bar is a native one the page cannot draw over: it hides while the sheet is open. -->
<Story name="Layers sheet, native tab bar">
  {#snippet template()}
    <ModalOverBarsDemo kind="layers" chrome="native" />
  {/snippet}
</Story>

<!-- A plain sheet with content long enough to scroll, over the tabs. -->
<Story name="Sheet">
  {#snippet template()}
    <ModalOverBarsDemo kind="sheet" />
  {/snippet}
</Story>

<!-- A dialog over the tabs. -->
<Story name="Dialog">
  {#snippet template()}
    <ModalOverBarsDemo kind="dialog" />
  {/snippet}
</Story>
