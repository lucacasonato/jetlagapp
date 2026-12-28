<!--
  Two to five exclusive options shown together: S, M, L; metric or imperial;
  map or feed (04 §5.2). A radio group: the arrow keys move and select, and
  assistive technology reads "n of m". `label` names the group. It is not
  drawn.

  iOS: a sunken track with a raised thumb on the selected segment. Android:
  outlined segmented buttons; the selected one is filled with the accent
  container and has a check (a segment that has an icon keeps its icon, and
  with more than three options the check is left out to keep the labels
  whole). Web: outlined, the selected one filled with the solid accent. The
  text never changes weight or size with the state, so nothing moves when you
  select. A label that does not fit is cut with an ellipsis, never in the
  middle of a word onto a second line.
-->
<script lang="ts">
  import { useHaptics } from "../context/haptics.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { ChoiceOption } from "./types.ts";

  interface Props {
    label: TextContent;
    options: readonly ChoiceOption[];
    value?: string | undefined;
    size?: "md" | "sm";
    disabled?: boolean;
    onChange?: ((value: string) => void) | undefined;
  }

  let {
    label,
    options,
    value = $bindable(),
    size = "md",
    disabled = false,
    onChange,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const name = $props.id();
  const haptics = useHaptics();

  const isOff = (option: ChoiceOption): boolean => disabled || option.disabled === true;
</script>

<div
  class="segmented"
  role="radiogroup"
  aria-label={messages.resolve(label)}
  data-look={look.value}
  data-size={size}
  data-count={options.length > 3 ? "many" : "few"}
  data-disabled={disabled || undefined}
>
  {#each options as option (option.value)}
    <label class="segment" data-disabled={isOff(option) || undefined} data-selected={value === option.value || undefined}>
      <StateLayer look={look.value} inert={isOff(option)} />
      <input
        class="native"
        type="radio"
        {name}
        value={option.value}
        checked={value === option.value}
        disabled={disabled || option.disabled}
        onchange={() => {
          value = option.value;
          haptics.selection();
          onChange?.(option.value);
        }}
      />
      <span class="face">
        {#if option.icon !== undefined}
          <Icon name={option.icon} size="sm" />
        {/if}
        <span class="anchor">
          {#if option.icon === undefined && look.value === "android" && options.length <= 3}
            <span class="check"><ControlGlyph name="check" /></span>
          {/if}
          <span class="label">
            <Text msg={option.label} role={size === "sm" ? "footnote" : "callout"} tone="inherit" />
          </span>
        </span>
      </span>
    </label>
  {/each}
</div>

<style>
  .segmented {
    --seg-h: 40px;
    --seg-r: 9999px;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    box-sizing: border-box;
    min-inline-size: 0;
    border: var(--wp-border-outline) solid var(--wp-sys-border-default);
    border-radius: var(--seg-r);
    background: transparent;
  }

  .segmented[data-size="sm"] {
    --seg-h: 32px;
  }

  .segment {
    position: relative;
    display: flex;
    min-inline-size: 0;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  /* Rounded outer corners on the first and last segment: the fill, the state
     layer and the focus ring follow them, so nothing is clipped. */
  .segment:first-child {
    border-start-start-radius: var(--seg-r);
    border-end-start-radius: var(--seg-r);
  }

  .segment:last-child {
    border-start-end-radius: var(--seg-r);
    border-end-end-radius: var(--seg-r);
  }

  .segment + .segment {
    border-inline-start: var(--wp-border-outline) solid var(--wp-sys-border-default);
  }

  /* The hit area is at least the target size even where the drawn control is
     shorter. */
  .segment::before {
    content: "";
    position: absolute;
    inset-block: min(0px, calc((var(--seg-h) - var(--wp-size-target-min)) / 2));
    inset-inline: 0;
  }

  .native {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }

  .face {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-inline-size: 0;
    block-size: var(--seg-h);
    padding-inline: var(--wp-space-300);
    border-radius: inherit;
    color: var(--wp-sys-text-primary);
    text-align: center;
    transition:
      background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .segmented[data-count="many"] .face {
    padding-inline: var(--wp-space-100);
  }

  .segmented[data-size="sm"] .face {
    padding-inline: var(--wp-space-200);
  }

  /* Android with checks: room for the 16 px check on both sides, so even a
     label cut with an ellipsis leaves the check inside its segment. */
  .segmented[data-look="android"][data-count="few"] .face {
    padding-inline: calc(var(--wp-space-200) + 16px);
  }

  /* One line, cut with an ellipsis. The text keeps its weight when selected,
     so the layout does not move. */
  .label {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.2;
  }

  .label :global(.text) {
    white-space: inherit;
    overflow-wrap: normal;
    hyphens: manual;
  }

  /* The check hangs just before the label, outside its box, so the label
     stays centred and does not move when the check appears. */
  .anchor {
    position: relative;
    display: flex;
    min-inline-size: 0;
  }

  .check {
    position: absolute;
    inset-inline-end: calc(100% + var(--wp-space-100));
    inset-block-start: 50%;
    translate: 0 -50%;
    display: inline-flex;
    opacity: 0;
    --wp-glyph-size: 16px;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .segment[data-selected] .check {
    opacity: 1;
  }

  .segment[data-selected] .face {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .native:focus-visible + .face {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
  }

  /* Web: a strong filled selection. */
  .segmented[data-look="web"] .segment[data-selected] .face {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .segmented[data-look="web"] .segment[data-selected] {
    --wp-state-layer-color: var(--wp-on-accent-solid);
  }

  /* iOS: a sunken track, a raised thumb; 36 px high (28 px small). */
  .segmented[data-look="ios"] {
    --seg-h: 36px;
    --seg-r: 10px;
    padding: 2px;
    border-color: transparent;
    background: var(--wp-sys-surface-sunken);
  }

  .segmented[data-look="ios"][data-size="sm"] {
    --seg-h: 28px;
  }

  .segmented[data-look="ios"] .segment,
  .segmented[data-look="ios"] .segment:first-child,
  .segmented[data-look="ios"] .segment:last-child {
    --seg-r: 8px;
    border-radius: var(--seg-r);
  }

  .segmented[data-look="ios"] .segment + .segment {
    border-inline-start: 0;
  }

  .segmented[data-look="ios"] .segment[data-selected] .face {
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-1-shadow);
  }

  .segmented[data-look="ios"] .native:focus-visible + .face {
    outline-offset: 0;
  }

  /* Android: Material outlined segmented buttons, fully rounded. */
  .segmented[data-look="android"] .segment[data-selected] {
    --wp-state-layer-color: var(--wp-on-accent-container);
  }

  .segmented[data-disabled],
  .segment[data-disabled] {
    cursor: not-allowed;
  }

  .segmented[data-disabled] .face,
  .segment[data-disabled] .face {
    color: var(--wp-sys-text-disabled);
  }

  .segmented[data-disabled] .segment[data-selected] .face,
  .segmented .segment[data-disabled][data-selected] .face {
    color: var(--wp-sys-text-disabled);
    background: color-mix(in srgb, var(--wp-sys-text-disabled) 22%, transparent);
  }
</style>