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
  import { storyMedia } from "./storydata.ts";

  interface Props {
    initiallyOpen?: boolean;
    startAt?: number;
    /** Only the first picture, so there is nothing to move to. */
    single?: boolean;
  }

  const { initiallyOpen = false, startAt = 0, single = false }: Props = $props();

  const items = $derived(single ? storyMedia().slice(0, 1) : storyMedia());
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
</Stack>

<MediaViewer
  bind:open
  bind:index
  {items}
  onShare={(id) => (shared = id)}
  onSave={(id) => (saved = id)}
/>
