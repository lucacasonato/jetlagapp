<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import PickDemo from "./PickDemo.svelte";
  import PickList from "./PickList.svelte";

  const { Story } = defineMeta({
    title: "Curses/PickList",
    component: PickList,
    parameters: { status: "beta" },
  });
</script>

<!-- A station list to search and choose from: Time Trap, Long Shot. -->
<Story name="Stations">
  {#snippet template()}
    <PickDemo />
  {/snippet}
</Story>

<!-- A line can carry a hint under its name. -->
<Story name="With a hint">
  {#snippet template()}
    <PickDemo hints />
  {/snippet}
</Story>

<!-- Nearest first, with how far each is at the end of its line. -->
<Story name="Nearest first">
  {#snippet template()}
    <PickDemo near />
  {/snippet}
</Story>

<!-- A long list is read by section: each has a heading and an icon. -->
<Story name="In sections">
  {#snippet template()}
    <PickDemo grouped />
  {/snippet}
</Story>

<!-- Nothing matches the search, or the list has nothing in it. -->
<Story name="Empty">
  {#snippet template()}
    <PickDemo empty />
  {/snippet}
</Story>

<!-- The list is still being read. -->
<Story name="Loading">
  {#snippet template()}
    <PickDemo loading />
  {/snippet}
</Story>
