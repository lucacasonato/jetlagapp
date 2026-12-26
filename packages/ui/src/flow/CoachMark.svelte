<!--
  A first-run hint anchored to an element (04 §5.3). It is a Popover that
  keeps its place on every width instead of turning into a sheet, with an
  arrow that points at the element and a spotlight that dims the rest of the
  screen and leaves the element lit. It does not block: the dim takes no
  press, nothing behind it is inert, Escape or a press elsewhere dismisses
  it, and focus goes to its button and returns to the anchor. The title is
  the popover's heading.

  "Once per role" is the caller's rule: show it when it has not been seen and
  record it in `onDismiss`, which runs for every way out. With `onNext` and a
  `step` it is one of a tour: the button reads "Next" and `onNext` moves on.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { sessionRef } from "../context/session-messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Popover from "../overlays/Popover.svelte";

  interface Props {
    open?: boolean;
    anchor: HTMLElement | undefined;
    placement?: string;
    title: TextContent;
    body: TextContent;
    /** Position in a tour, from 1. */
    step?: { readonly current: number; readonly total: number } | undefined;
    onNext?: (() => void) | undefined;
    /** Runs when it closes by any route, "Got it" included. */
    onDismiss?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    anchor,
    placement = "bottom",
    title,
    body,
    step,
    onNext,
    onDismiss,
  }: Props = $props();

  const last = $derived(step === undefined || step.current >= step.total);
  const advance = $derived(onNext !== undefined && !last);

  function press(): void {
    if (advance) {
      onNext?.();
      return;
    }
    open = false;
    onDismiss?.();
  }
</script>

<Popover bind:open {anchor} {placement} {title} {onDismiss} compactBelow={0} arrow spotlight>
  <div class="mark" data-coach>
    <Text msg={body} role="callout" tone="secondary" as="p" />
    <div class="action" data-step={step !== undefined || undefined}>
      {#if step !== undefined}
        <Text
          msg={sessionRef("coachStep", { current: step.current, total: step.total })}
          role="caption"
          tone="secondary"
          numeric
        />
      {/if}
      <Button
        label={sessionRef(advance ? "next" : "gotIt")}
        variant="tertiary"
        onPress={press}
      />
    </div>
  </div>
</Popover>

<style>
  .mark {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  /* The step at the start, the button at the end. The text button's own
     inset puts its label in line with the text above, so its box reaches a
     step past the panel's padding. */
  .action {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    margin-inline-end: calc(var(--wp-space-400) * -1);
    margin-block-end: calc(var(--wp-space-200) * -1);
  }

  .action[data-step] {
    justify-content: space-between;
  }
</style>
