<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import PhotoRedactor from "./PhotoRedactor.svelte";
  import RedactDemo from "./RedactDemo.svelte";

  const { Story } = defineMeta({
    title: "Media/PhotoRedactor",
    component: PhotoRedactor,
    parameters: { status: "beta" },
  });
</script>

<!-- Closed, with the button that opens it. The interaction tests start here. -->
<Story name="Trigger">
  {#snippet template()}
    <RedactDemo />
  {/snippet}
</Story>

<!-- A photo answer as it opens: the reminder, nothing hidden, the rule not ticked. -->
<Story name="Answer">
  {#snippet template()}
    <RedactDemo initiallyOpen />
  {/snippet}
</Story>

<!-- A box over the station sign and the street sign pixelated, ready to send. -->
<Story name="Marked">
  {#snippet template()}
    <RedactDemo initiallyOpen marked />
  {/snippet}
</Story>

<!-- A photo for the feed: no rule and no Send as is; Done keeps the marks. -->
<Story name="Feed">
  {#snippet template()}
    <RedactDemo initiallyOpen answer={false} marked />
  {/snippet}
</Story>

<!-- The picture is being made: the actions wait. -->
<Story name="Busy">
  {#snippet template()}
    <RedactDemo initiallyOpen marked busy />
  {/snippet}
</Story>
