<!--
  A whole number you raise and lower by steps: rotations, push-ups (04 §5.2).
  The value is a spinbutton: the arrow keys, Page up and down, Home and End
  change it, and screen readers can adjust it. The minus and plus buttons do
  the same for touch and each has a name ("Increase Rotations").

  The stepper fills the width it is given, so the buttons stay where they are
  when the value changes. iOS: the value, then one joined capsule with minus
  and plus (like UIStepper). Android and web: round tonal buttons with the
  value between them. The order of the elements is the visual order.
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

{#snippet value_()}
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
{/snippet}

<div class="stepper" role="group" aria-labelledby={labelId} data-look={look.value} data-disabled={disabled || undefined}>
  <Text id={labelId} msg={label} role="label" tone="secondary" />
  <div class="row">
    {#if look.value === "ios"}
      {@render value_()}
      <span class="capsule">
        <StepButton shape="half" direction={-1} subject={label} disabled={disabled || value <= min} onPress={() => set(stepBy(value, -1, min, max, step))} />
        <span class="divider"></span>
        <StepButton shape="half" direction={1} subject={label} disabled={disabled || value >= max} onPress={() => set(stepBy(value, 1, min, max, step))} />
      </span>
    {:else}
      <StepButton direction={-1} subject={label} disabled={disabled || value <= min} onPress={() => set(stepBy(value, -1, min, max, step))} />
      {@render value_()}
      <StepButton direction={1} subject={label} disabled={disabled || value >= max} onPress={() => set(stepBy(value, 1, min, max, step))} />
    {/if}
  </div>
</div>

<style>
  .stepper {
    display: grid;
    gap: var(--wp-space-100);
    inline-size: 100%;
    max-inline-size: 24rem;
    min-inline-size: 0;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
  }

  /* The value takes the space between the buttons and keeps one line. */
  .value {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 0;
    min-inline-size: 0;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-100);
    border-radius: var(--wp-radius-md);
    white-space: nowrap;
  }

  .value :global(.text) {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .value:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  /* Disabled: the value dims with the buttons. The label keeps its contrast
     (it is not part of the disabled control). */
  .stepper[data-disabled] .value :global(.text) {
    color: var(--wp-sys-text-disabled);
  }

  /* iOS: the value at the start, one capsule at the end. */
  .stepper[data-look="ios"] .value {
    justify-content: flex-start;
    padding-inline: 0;
  }

  .capsule {
    display: inline-flex;
    flex: none;
    align-items: center;
    overflow: hidden;
    border-radius: 8px;
    background: var(--wp-sys-surface-sunken);
  }

  /* The capsule clips, so the focus ring sits inside the half. */
  .capsule :global(.pressable:focus-visible) {
    outline-offset: -3px;
    box-shadow: none;
  }

  .divider {
    inline-size: 1px;
    block-size: 18px;
    background: var(--wp-sys-border-default);
    opacity: 0.4;
  }
</style>
