<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Announcer from "./Announcer.svelte";
  import AnnouncerDemo from "./AnnouncerDemo.svelte";

  const { Story } = defineMeta({
    title: "Accessibility/Announcer",
    component: Announcer,
    parameters: { status: "beta" },
  });
</script>

<!--
  The gallery frame already hosts an Announcer. The buttons post to it: the
  first message is spoken once, the second interrupts. The regions are
  visually hidden: inspect them in the accessibility tree.
-->
<Story name="Default">
  {#snippet template()}
    <AnnouncerDemo />
  {/snippet}
</Story>
