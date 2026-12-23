<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnchoredDemo from "./AnchoredDemo.svelte";
  import Menu from "./Menu.svelte";

  const { Story } = defineMeta({
    title: "Overlays/Menu",
    component: Menu,
    parameters: { status: "beta" },
  });
</script>

<Story name="Trigger">
  {#snippet template()}
    <AnchoredDemo kind="menu" />
  {/snippet}
</Story>

<!-- Open: items, a divider, a group with a disabled and a destructive item. -->
<Story name="Open">
  {#snippet template()}
    <AnchoredDemo kind="menu" initiallyOpen />
  {/snippet}
</Story>
