<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FeedDemo from "./FeedDemo.svelte";
  import FeedList from "./FeedList.svelte";

  const { Story } = defineMeta({
    title: "Feed/FeedList",
    component: FeedList,
    parameters: { status: "beta" },
  });
</script>

<!-- Every kind of item. New messages while you are at the bottom keep you there; scrolled up they show a pill. Earlier pages load at the top. -->
<Story name="Interactive">
  {#snippet template()}
    <FeedDemo />
  {/snippet}
</Story>

<Story name="Short">
  {#snippet template()}
    <FeedDemo scenario="short" />
  {/snippet}
</Story>

<Story name="Empty">
  {#snippet template()}
    <FeedDemo scenario="empty" />
  {/snippet}
</Story>
