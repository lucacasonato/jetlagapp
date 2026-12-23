<!--
  Story harness for Sheet: a button that opens it, a readout of the current
  detent for the tests, and content that is long enough to scroll.
-->
<script lang="ts">
  import { displayMessages, fixtureMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ActionButton from "../internal/ActionButton.svelte";
  import Sheet from "./Sheet.svelte";
  import type { Detent, SheetSize } from "./detents.ts";

  interface Props {
    initiallyOpen?: boolean;
    size?: SheetSize;
    blocking?: boolean;
    persistent?: boolean;
    detents?: readonly Detent[] | undefined;
    paragraphs?: number;
  }

  const {
    initiallyOpen = false,
    size = "medium",
    blocking = false,
    persistent = false,
    detents,
    paragraphs = 6,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  let detent = $state<Detent | undefined>();
</script>

<div class="stage">
  <Stack gap="300" align="start">
    <ActionButton label={displayMessages.action.open} onPress={() => (open = true)} />
    <ActionButton label={fixtureMessages.action.ask} />
    <span data-testid="detent"><Text msg={value(detent ?? "none")} /></span>
  </Stack>
</div>

<Sheet bind:open bind:detent title={displayMessages.sheet.title} {size} {blocking} {persistent} {detents}>
  <Stack gap="300">
    {#each Array.from({ length: paragraphs }, (_, index) => index) as index (index)}
      <Text msg={displayMessages.sheet.body} as="p" />
    {/each}
  </Stack>
</Sheet>

<style>
  .stage {
    min-block-size: 100%;
  }
</style>
