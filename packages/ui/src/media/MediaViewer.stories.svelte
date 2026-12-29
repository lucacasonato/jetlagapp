<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MediaDemo from "./MediaDemo.svelte";
  import MediaViewer from "./MediaViewer.svelte";

  const { Story } = defineMeta({
    title: "Media/MediaViewer",
    component: MediaViewer,
    parameters: { status: "beta" },
  });
</script>

<!-- Closed, with the button that opens it. The interaction tests start here. -->
<Story name="Trigger">
  {#snippet template()}
    <MediaDemo />
  {/snippet}
</Story>

<!-- A picture with a caption, open. The visual baseline. -->
<Story name="Open">
  {#snippet template()}
    <MediaDemo initiallyOpen />
  {/snippet}
</Story>

<!-- A single picture: no position, previous or next. -->
<Story name="Single">
  {#snippet template()}
    <MediaDemo initiallyOpen single />
  {/snippet}
</Story>

<!-- Closed, with a thumbnail a swipe away lands on. -->
<Story name="Thumbnail">
  {#snippet template()}
    <MediaDemo thumb />
  {/snippet}
</Story>

<!-- Twelve pictures: the dots show five, the outer ones smaller. -->
<Story name="Many">
  {#snippet template()}
    <MediaDemo initiallyOpen many={12} startAt={5} />
  {/snippet}
</Story>

<!-- A video: the platform player. -->
<Story name="Video">
  {#snippet template()}
    <MediaDemo initiallyOpen startAt={2} />
  {/snippet}
</Story>

<!-- An item the viewer may not see: a placeholder, no picture, no caption. -->
<Story name="Withheld">
  {#snippet template()}
    <MediaDemo initiallyOpen startAt={3} />
  {/snippet}
</Story>
