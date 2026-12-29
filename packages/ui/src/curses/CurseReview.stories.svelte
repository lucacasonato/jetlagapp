<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CurseReview from "./CurseReview.svelte";
  import ReviewDemo from "./ReviewDemo.svelte";

  const { Story } = defineMeta({
    title: "Curses/CurseReview",
    component: CurseReview,
    parameters: { status: "beta" },
  });
</script>

<!-- The hider sees the photos the seekers sent. Looks good confirms, Dispute turns the claim down. -->
<Story name="With photos">
  {#snippet template()}
    <ReviewDemo />
  {/snippet}
</Story>

<!-- The claim stands by itself when the timer runs out. -->
<Story name="Auto-confirm timer">
  {#snippet template()}
    <ReviewDemo photos={1} timer />
  {/snippet}
</Story>

<!-- A claim with no photo, only a note. -->
<Story name="Note only">
  {#snippet template()}
    <ReviewDemo photos={0} note />
  {/snippet}
</Story>

<!-- No evidence came with the claim. -->
<Story name="No evidence">
  {#snippet template()}
    <ReviewDemo photos={0} />
  {/snippet}
</Story>

<!-- The verdict was sent and waits for the server. -->
<Story name="Sending">
  {#snippet template()}
    <ReviewDemo timer sending />
  {/snippet}
</Story>
