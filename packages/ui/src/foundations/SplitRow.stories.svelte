<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import SplitRow from "./SplitRow.svelte";
  import SplitRowDemo from "./SplitRowDemo.svelte";

  const { Story } = defineMeta({
    title: "Foundations/SplitRow",
    component: SplitRow,
    parameters: { status: "beta" },
  });
</script>

<!--
  A row with a main button and a trailing control is one surface. Top to
  bottom: rest; the row hovered (one fill to the row's own corners, under the
  "More" button); the pointer on the button (the row stays hovered and the
  button's own round highlight sits inside it); the row pressed (iOS: the
  whole-row highlight; Android: the ripple); selected, with its edge.
-->
<Story name="States">
  {#snippet template()}
    <SplitRowDemo />
  {/snippet}
</Story>

<!-- Keyboard focus on the main button rings the whole row, with the row's corners. -->
<Story name="Focus on the row">
  {#snippet template()}
    <SplitRowDemo focus="main" />
  {/snippet}
</Story>

<!-- Keyboard focus on the trailing button rings that button alone, as a circle. -->
<Story name="Focus on the control">
  {#snippet template()}
    <SplitRowDemo focus="control" />
  {/snippet}
</Story>
