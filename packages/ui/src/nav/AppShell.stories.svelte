<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AppShell from "./AppShell.svelte";
  import AppShellDemo from "./AppShellDemo.svelte";

  const { Story } = defineMeta({
    title: "Navigation/AppShell",
    component: AppShell,
    parameters: { status: "beta" },
  });
</script>

<!-- The shell sizes itself: a bottom bar when narrow, a rail, then the sidebar. -->
<Story name="Default">
  {#snippet template()}
    <AppShellDemo />
  {/snippet}
</Story>

<!-- Compact, medium and expanded, forced. Expanded shows the second pane. -->
<Story name="Compact">
  {#snippet template()}
    <AppShellDemo windowClass="compact" />
  {/snippet}
</Story>

<Story name="Medium">
  {#snippet template()}
    <AppShellDemo windowClass="medium" />
  {/snippet}
</Story>

<Story name="Expanded">
  {#snippet template()}
    <AppShellDemo windowClass="expanded" twoPane />
  {/snippet}
</Story>

<!-- The active strip above the content and the return-to-game bar above the tabs. -->
<Story name="GameSlots">
  {#snippet template()}
    <AppShellDemo windowClass="compact" slots />
  {/snippet}
</Story>

<!-- The iOS shell with the native tab bar simulated. -->
<Story name="NativeChrome">
  {#snippet template()}
    <AppShellDemo chrome="native" windowClass="compact" slots />
  {/snippet}
</Story>
