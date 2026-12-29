<!--
  Story harness for MediaViewer: a button that opens it and readouts of the
  item shown and of what was shared or saved, for the tests.
-->
<script lang="ts">
  import { flowMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import MediaViewer from "./MediaViewer.svelte";
  import { thumbRect } from "./origin.ts";
  import { storyMedia, storyMediaMany } from "./storydata.ts";

  interface Props {
    initiallyOpen?: boolean;
    startAt?: number;
    /** Only the first picture, so there is nothing to move to. */
    single?: boolean;
    /** This many pictures instead of the four. */
    many?: number;
    /** A thumbnail of the first picture on the page, for a swipe away to land on. */
    thumb?: boolean;
  }

  const { initiallyOpen = false, startAt = 0, single = false, many, thumb = false }: Props = $props();

  const items = $derived(
    many !== undefined ? storyMediaMany(many) : single ? storyMedia().slice(0, 1) : storyMedia(),
  );
  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  // svelte-ignore state_referenced_locally
  let index = $state(startAt);
  let shared = $state("none");
  let saved = $state("none");
</script>

<Stack gap="300" align="start">
  <Button label={flowMessages.media.open} onPress={() => (open = true)} />
  <span data-testid="shared"><Text msg={value(shared)} /></span>
  <span data-testid="saved"><Text msg={value(saved)} /></span>
  {#if thumb && items[0] !== undefined}
    <img class="thumb" data-media-thumb={items[0].id} src={items[0].src} alt="" width="72" height="72" />
  {/if}
</Stack>

<MediaViewer
  bind:open
  bind:index
  {items}
  origin={(item) => thumbRect(item.id)}
  onShare={(id) => (shared = id)}
  onSave={(id) => (saved = id)}
/>

<style>
  .thumb {
    object-fit: cover;
    border-radius: var(--wp-radius-md);
  }
</style>
