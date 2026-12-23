<!--
  A whole number you raise and lower by steps: rotations, push-ups (04 §5.2).
  The value is a spinbutton: the arrow keys, Page up and down, Home and End
  change it, and screen readers can adjust it. The minus and plus buttons do
  the same for touch and each has a name ("Increase Rotations").

  iOS: grey capsule buttons. Android and web: round buttons in the accent
  container. The order is always minus, value, plus.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getFormatters } from "../format/context.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import { snap, stepBy } from "./slider.ts";
  import StepButton from "./StepButton.svelte";

  interface Props {
    label: TextContent;
    value?: number;
    min?: number;
    max?: number;
    step?: number;
    /** The text for a value. Defaults to the number in the locale. */
    format?: ((value: number) => TextContent) | undefined;
    disabled?: boolean;
    onChange?: ((value: number) => void) | undefined;
  }

  let {
    label,
    value = $bindable(0),
    min = 0,
    max = 99,
    step = 1,
    format,
    disabled = false,
    onChange,
  }: Props = $props();

  const messages = getMessagesContext();
  const formatters = getFormatters();
  const look = useLook();
  const labelId = $props.id();

  const shown = $derived(format?.(value) ?? userText(formatters.count(value)));

  function set(next: number): void {
    const snapped = snap(next, min, max, step);
    if (snapped === value) return;
    value = snapped;
    onChange?.(snapped);
  }

  function keydown(event: KeyboardEvent): void {
    if (disabled) return;
    const big = step * 10;
    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        set(stepBy(value, 1, min, max, step));
        break;
      case "ArrowDown":
      case "ArrowLeft":
        set(stepBy(value, -1, min, max, step));
        break;
      case "PageUp":
        set(value + big);
        break;
      case "PageDown":
        set(value - big);
        break;
      case "Home":
        set(min);
        break;
      case "End":
        set(max);
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

<div class="stepper" role="group" aria-labelledby={labelId} data-look={look.value} data-disabled={disabled || undefined}>
  <Text id={labelId} msg={label} role="label" tone="secondary" />
  <div class="row">
    <StepButton direction={-1} subject={label} disabled={disabled || value <= min} onPress={() => set(stepBy(value, -1, min, max, step))} />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="value"
      role="spinbutton"
      tabindex={disabled ? -1 : 0}
      aria-labelledby={labelId}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={messages.resolve(shown)}
      aria-disabled={disabled || undefined}
      onkeydown={keydown}
    >
      <Text msg={shown} role="title3" numeric />
    </div>
    <StepButton direction={1} subject={label} disabled={disabled || value >= max} onPress={() => set(stepBy(value, 1, min, max, step))} />
  </div>
</div>

<style>
  .stepper {
    display: inline-grid;
    gap: var(--wp-space-100);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .value {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: calc(var(--wp-size-target-min) * 1.25);
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-md);
  }

  .value:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .stepper[data-disabled] .value {
    color: var(--wp-sys-text-disabled);
  }

  /* Android and web: round buttons with a container. */
  .stepper :global(.step) {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  /* iOS: plain grey capsules. */
  .stepper[data-look="ios"] :global(.step) {
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-primary);
  }
</style>
