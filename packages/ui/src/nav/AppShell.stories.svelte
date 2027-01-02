<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AppShell from "./AppShell.svelte";
  import AppShellDemo from "./AppShellDemo.svelte";
  import GameStartDemo from "./GameStartDemo.svelte";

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

<!-- A game that has just started, under a 54px status bar: the screen pads for it until the role strip arrives, then the strip does. The top inset is taken once. -->
<Story name="GameStart">
  {#snippet template()}
    <GameStartDemo />
  {/snippet}
</Story>

<Story name="GameStarted">
  {#snippet template()}
    <GameStartDemo started />
  {/snippet}
</Story>
