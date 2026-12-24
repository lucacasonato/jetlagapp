<!--
  The header of a multi-step flow (04 §5.3): a back button, "Step 2 of 4",
  the title of the current step and a row of hexagon markers on a line. The
  markers are decoration for the eye. A screen reader gets the list of steps
  with the state of each (done, current, needs attention) and "Step 2 of 4"
  as text, so progress never rests on shape or colour.

  `current` is the index of the step being shown. A step with `status`
  `error` is flagged whatever its position. Back shows when `onBack` is given.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import { useLook } from "../context/look.ts";
  import IconButton from "../actions/IconButton.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { type FlowStep, markerState } from "./flow.ts";

  interface Props {
    steps: readonly FlowStep[];
    /** Index of the step being shown. */
    current: number;
    onBack?: (() => void) | undefined;
    /** Heading level of the step title. */
    level?: 1 | 2;
  }

  const { steps, current, onBack, level = 1 }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const index = $derived(Math.min(Math.max(current, 0), steps.length - 1));
  const title = $derived(steps[index]?.title);
  const markers = $derived(
    steps.map((step, position) => ({ step, state: markerState(step, position, index) })),
  );
</script>

<header class="stepper" data-look={look.value}>
  <div class="top">
    <span class="back">
      {#if onBack !== undefined}
        <span class="flip">
          <IconButton icon="ui.chevronRight" label={sessionRef("back")} onPress={onBack} />
        </span>
      {/if}
    </span>
    <div class="titles">
      <Text
        msg={sessionRef("flowStep", { current: index + 1, total: steps.length })}
        role="caption"
        tone="secondary"
        numeric
      />
      {#if title !== undefined}
        <Text msg={title} role="title3" as={level === 1 ? "h1" : "h2"} />
      {/if}
    </div>
  </div>
  <ol class="markers" aria-label={messages.resolve(sessionRef("flowSteps"))}>
    {#each markers as { step, state }, position (step.id)}
      <li class="item" data-state={state} aria-current={state === "current" ? "step" : undefined}>
        <span class="marker" aria-hidden="true">
          {#if state === "done"}
            <Icon name="ui.check" size="sm" />
          {:else if state === "error"}
            <Icon name="ui.warning" size="sm" />
          {:else}
            <Text msg={{ key: "common.badge.count", params: { count: position + 1 } }} role="caption" tone="inherit" numeric />
          {/if}
        </span>
        <VisuallyHidden>
          <Text
            msg={sessionRef("flowStepLabel", { state, title: messages.resolve(step.title) })}
            role="caption"
          />
        </VisuallyHidden>
      </li>
    {/each}
  </ol>
</header>

<style>
  .stepper {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-400) var(--wp-space-300);
    color: var(--wp-sys-text-primary);
  }

  .top {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  /* Keeps the title where it is when there is no back button. */
  .back {
    display: inline-flex;
    flex: none;
    min-inline-size: var(--wp-size-target-min);
  }

  /* The chevron points forward. Back is the same glyph turned around. */
  .flip {
    display: inline-flex;
    transform: scaleX(-1);
  }

  .titles {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 0;
  }

  .markers {
    display: flex;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .item {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
  }

  /* The line runs through the markers. Done steps colour it. */
  .item::before {
    content: "";
    position: absolute;
    inset-inline: 0;
    block-size: 2px;
    background: var(--wp-sys-border-default);
  }

  .item:first-child::before {
    inset-inline-start: 50%;
  }

  .item:last-child::before {
    inset-inline-end: 50%;
  }

  .item[data-state="done"]::before,
  .item[data-state="current"]:not(:first-child)::before {
    background: var(--wp-accent);
  }

  .item[data-state="current"]:not(:last-child)::before {
    background: linear-gradient(to right, var(--wp-accent) 50%, var(--wp-sys-border-default) 50%);
  }

  .item[data-state="current"]:not(:last-child):dir(rtl)::before {
    background: linear-gradient(to left, var(--wp-accent) 50%, var(--wp-sys-border-default) 50%);
  }

  .marker {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 2rem;
    block-size: 2rem;
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
    clip-path: polygon(25% 6.7%, 75% 6.7%, 100% 50%, 75% 93.3%, 25% 93.3%, 0 50%);
  }

  .item[data-state="done"] .marker {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .item[data-state="current"] .marker {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .item[data-state="error"] .marker {
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  @media (forced-colors: active) {
    .marker {
      border: 1px solid CanvasText;
    }
  }
</style>
