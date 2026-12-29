<!--
  Story harness for Sheet: a button that opens it, a readout of the current
  detent for the tests, and content that is long enough to scroll.
  `remounts`: the open sheet's screen is replaced that many times, as a tab
  switch does, and a readout counts them.
-->
<script lang="ts">
  import { displayMessages, fixtureMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import { noop } from "../internal/actions.ts";
  import Sheet from "./Sheet.svelte";
  import type { Detent, SheetSize } from "./detents.ts";

  interface Props {
    initiallyOpen?: boolean;
    size?: SheetSize;
    blocking?: boolean;
    persistent?: boolean;
    detents?: readonly Detent[] | undefined;
    paragraphs?: number;
    /** The detent it opens at. */
    initialDetent?: Detent | undefined;
    /** Text on the page behind, to see it reflow beside a side panel. */
    page?: boolean;
    /** A "Leave game" button that takes the sheet away with its screen, open or not. */
    leavable?: boolean;
    remounts?: number;
  }

  const {
    initiallyOpen = false,
    size = "medium",
    blocking = false,
    persistent = false,
    detents,
    paragraphs = 6,
    initialDetent,
    page = false,
    leavable = false,
    remounts = 0,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  // svelte-ignore state_referenced_locally
  let detent = $state<Detent | undefined>(initialDetent);
  /** The screen that holds the sheet is shown. */
  let present = $state(true);
  let generation = $state(0);

  $effect(() => {
    if (remounts === 0) return;
    const timer = setInterval(() => {
      if (generation >= remounts) {
        clearInterval(timer);
        return;
      }
      generation += 1;
    }, 50);
    return () => clearInterval(timer);
  });
</script>

<div class="stage">
  <Stack gap="300" align="start">
    <Button label={displayMessages.action.open} onPress={() => (open = true)} />
    <Button label={fixtureMessages.action.ask} onPress={noop} />
    {#if leavable}
      <Button label={displayMessages.action.leave} onPress={() => (present = false)} />
    {/if}
    <span data-testid="detent"><Text msg={value(detent ?? "none")} /></span>
    {#if page}
      <div data-testid="page">
        <Stack gap="300">
          {#each [0, 1, 2] as index (index)}
            <Text msg={displayMessages.sheet.body} as="p" />
          {/each}
        </Stack>
      </div>
    {/if}
    <span data-testid="remounts"><Text msg={value(String(generation))} /></span>
  </Stack>
</div>

<!-- The screen goes away with the sheet in it, the way a tab switch takes a page away. -->
{#if present}
  <div class="screen-part">
    {#key generation}
      <Sheet bind:open bind:detent title={displayMessages.sheet.title} {size} {blocking} {persistent} {detents}>
        <Stack gap="300">
          {#each Array.from({ length: paragraphs }, (_, index) => index) as index (index)}
            <Text msg={displayMessages.sheet.body} as="p" />
          {/each}
        </Stack>
      </Sheet>
    {/key}
  </div>
{/if}

<style>
  .stage {
    min-block-size: 100%;
  }
</style>
