<!--
  A first-run hint anchored to an element (04 §5.3). It is a Popover that
  keeps its place on every width instead of turning into a sheet, and it does
  not block: nothing behind it is inert, Escape or a press elsewhere
  dismisses it, and focus goes to its button and returns to the anchor.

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

<Popover bind:open {anchor} {placement} {title} {onDismiss} compactBelow={0}>
  <div class="mark" data-coach>
    {#if step !== undefined}
      <Text
        msg={sessionRef("coachStep", { current: step.current, total: step.total })}
        role="caption"
        tone="secondary"
        numeric
      />
    {/if}
    <Text msg={title} role="bodyStrong" as="p" />
    <Text msg={body} role="callout" tone="secondary" as="p" />
    <div class="action">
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

  .action {
    display: flex;
    justify-content: flex-end;
  }
</style>
