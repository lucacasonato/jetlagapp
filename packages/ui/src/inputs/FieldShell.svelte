<!--
  The frame shared by the text inputs and Select (04 §5.2): the label, the
  bordered box that holds the control, and the supporting or error text under
  it. The label is always visible (never placeholder-only). Where it sits
  depends on the look: above the box (iOS, web) or inside the border and
  floating up when the field has focus or a value (Android).

  The control is in `children`. Give it the class `wp-field-input` to take the
  shared input styles, and the ids from `fieldIds`. The error sits in a polite
  live region, so an error that appears is read.

  Focus: a click or tap shows the platform's focused field (a thicker outline
  on Android and the web, only the caret on iOS). The full focus ring is for
  the keyboard.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { FieldIds } from "./field.ts";
  import { installFocusModality } from "../a11y/focus-modality.ts";

  interface Props {
    label: TextContent;
    ids: FieldIds;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    required?: boolean;
    disabled?: boolean;
    readonly?: boolean;
    /** The Android label sits on the border, not inside the box. */
    floated?: boolean;
    multiline?: boolean;
    /**
     * A fully rounded search bar. iOS and Android draw it as a filled bar
     * with no border; the web keeps the outline.
     */
    pill?: boolean;
    /** The label stays in the page for assistive technology only. */
    labelHidden?: boolean;
    /** Shown after the supporting text, at the end of the line (a counter). */
    aside?: Snippet | undefined;
    /** The box that holds the control, for anchoring a popup to it. */
    frame?: HTMLElement | undefined;
    children: Snippet;
  }

  let {
    label,
    ids,
    supportingText,
    error,
    required = false,
    disabled = false,
    readonly = false,
    floated = true,
    multiline = false,
    pill = false,
    labelHidden = false,
    aside,
    frame = $bindable(),
    children,
  }: Props = $props();

  const look = useLook();
  $effect(() => installFocusModality(document));

  // The control has the focus. `ring` is set when it came from the keyboard:
  // only then is the full focus ring drawn.
  let focused = $state(false);
  let ring = $state(false);
  // The Android notch in the outline is as wide as the floated label.
  let labelWidth = $state(0);

  const CONTROL = ".wp-field-input, .wp-field-focus";

  function focusin(event: FocusEvent): void {
    if (!(event.target instanceof Element) || !event.target.matches(CONTROL)) return;
    focused = true;
    ring = document.documentElement.getAttribute("data-input") === "keyboard";
  }

  function focusout(event: FocusEvent): void {
    if (!(event.target instanceof Element) || !event.target.matches(CONTROL)) return;
    focused = false;
    ring = false;
  }
</script>

<div
  class="field"
  data-look={look.value}
  data-error={error !== undefined || undefined}
  data-disabled={disabled || undefined}
  data-readonly={readonly || undefined}
  data-floated={floated || undefined}
  data-multiline={multiline || undefined}
  data-pill={pill || undefined}
  data-label-hidden={labelHidden || undefined}
  data-focused={focused || undefined}
  data-ring={ring || undefined}
  style:--wp-notch-width="{labelWidth}px"
>
  <div class="box">
    <label
      class={["label", labelHidden && "hidden"]}
      for={ids.control}
      bind:clientWidth={labelWidth}
    >
      <Text msg={label} role="label" tone="inherit" />
      {#if required}
        <span class="required" aria-hidden="true">
          <Text msg={controlRef("required")} role="caption" tone="inherit" />
        </span>
      {/if}
    </label>
    <!-- Focus events bubble here from the control. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="frame" bind:this={frame} onfocusin={focusin} onfocusout={focusout}>
      <span class="outline" aria-hidden="true"></span>
      {@render children()}
    </div>
  </div>
  <div class="support">
    <!-- Always in the page, so a live region announces what appears in it. -->
    <div class="errors" aria-live="polite">
      {#if error !== undefined}
        <div class="error" id={ids.error}>
          <ControlGlyph name="alert" />
          <Text msg={error} role="footnote" tone="danger" />
        </div>
      {/if}
    </div>
    {#if supportingText !== undefined || aside !== undefined}
      <div class="line">
        {#if supportingText !== undefined}
          <Text id={ids.supporting} msg={supportingText} role="footnote" tone="secondary" />
        {/if}
        {#if aside !== undefined}
          <span class="aside">{@render aside()}</span>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .field {
    grid-template-columns: minmax(0, 1fr);
    /* The edge colour for rest, hover and focus, and the extra thickness on
       focus. It is an inset shadow, so the box never changes size. */
    --wp-edge-rest: var(--wp-sys-border-default);
    --wp-edge-hover: var(--wp-sys-text-primary);
    --wp-edge-focus: var(--wp-accent);
    --wp-edge-focus-extra: 1px;
    --wp-field-radius: var(--wp-radius-md);
    --wp-field-fill: var(--wp-field-surface, var(--wp-sys-surface-raised));
    --wp-field-fill-hover: var(--wp-field-fill);
    display: grid;
    /* In a grid row taller than the field, the box keeps its own height. */
    align-content: start;
    min-inline-size: 0;
  }

  .box {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .label {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    align-items: baseline;
    color: var(--wp-sys-text-secondary);
  }

  .label.hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .required {
    color: var(--wp-sys-text-tertiary);
  }

  /* The border is drawn by `.outline`, so a thicker border on focus does not
     move the content, and the Android outline can have a notch. */
  .frame {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-field-radius);
    background: var(--wp-field-fill);
    color: var(--wp-sys-text-primary);
    transition: background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .outline {
    position: absolute;
    inset: calc(-1 * var(--wp-border-frame-chip));
    box-sizing: border-box;
    border: var(--wp-border-frame-chip) solid var(--wp-edge-rest);
    border-radius: inherit;
    pointer-events: none;
    transition:
      border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      box-shadow var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .field[data-focused] .outline {
    border-color: var(--wp-edge-focus);
    box-shadow: inset 0 0 0 var(--wp-edge-focus-extra) var(--wp-edge-focus);
  }

  @media (hover: hover) {
    .field:not([data-disabled], [data-readonly], [data-focused]) .frame:hover {
      background: var(--wp-field-fill-hover);
    }

    .field:not([data-disabled], [data-readonly], [data-focused]) .frame:hover .outline {
      border-color: var(--wp-edge-hover);
    }
  }

  /* The keyboard focus ring. */
  .field[data-ring]:is(:not([data-look="android"]), [data-pill]) .frame {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .frame :global(.wp-field-input) {
    flex: 1;
    align-self: stretch;
    box-sizing: border-box;
    min-inline-size: 0;
    margin: 0;
    padding: var(--wp-space-200) 0;
    border: 0;
    background: transparent;
    color: inherit;
    /* A value longer than the box ends in an ellipsis while not edited. */
    text-overflow: ellipsis;
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    outline: none;
    resize: none;
    appearance: none;
  }

  .frame :global(.wp-field-input::placeholder) {
    color: var(--wp-sys-text-tertiary);
    opacity: 1;
  }

  .frame :global(.wp-field-affix) {
    display: inline-flex;
    flex: none;
    align-items: center;
    color: var(--wp-sys-text-secondary);
  }

  /* A button in the field has a 48 px hit area, more than the field's inside.
     Counting it as its visible size keeps the field's height the same with or
     without it. */
  .frame :global(.wp-field-affix[data-button]) {
    margin-block: calc((var(--wp-size-icon-lg) - var(--wp-size-target-min)) / 2);
  }

  /* iOS: a rounded, filled field with the label above and no border. The
     fill is a wash of the text colour (as the system fills are), so it is a
     little darker than the surface in light and a little lighter in dark,
     on any surface. A sunken fill would be a hole in the dark theme. */
  .field[data-look="ios"] {
    --wp-field-radius: var(--wp-radius-lg);
    --wp-field-fill: color-mix(in srgb, var(--wp-sys-text-primary) 8%, transparent);
    --wp-field-fill-hover: color-mix(in srgb, var(--wp-field-fill), var(--wp-sys-text-primary) 6%);
    --wp-edge-rest: transparent;
    --wp-edge-hover: transparent;
    --wp-edge-focus: transparent;
    --wp-edge-focus-extra: 0px;
  }

  /* Android: an outlined field with a floating label on the border. Material 3
     outlined fields have no container fill: the outline is the field. */
  .field[data-look="android"] {
    --wp-field-radius: var(--wp-radius-xs);
    --wp-field-fill: transparent;
    --wp-field-fill-hover: transparent;
  }

  .field[data-look="android"] .box {
    gap: 0;
  }

  .field[data-look="android"] .label:not(.hidden) {
    position: absolute;
    z-index: 1;
    inset-inline-start: var(--wp-space-300);
    inset-block-start: calc(var(--wp-size-target-min) / 2);
    translate: 0 -50%;
    max-inline-size: calc(100% - 2 * var(--wp-space-300));
    padding-inline: var(--wp-space-050);
    margin-inline-start: calc(-1 * var(--wp-space-050));
    pointer-events: none;
    transition: inset-block-start var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .field[data-look="android"][data-multiline] .label:not(.hidden) {
    inset-block-start: calc(var(--wp-space-200) + 0.5 * var(--wp-type-body-line));
  }

  /* A label on the border is one line. A long one is cut with an ellipsis,
     as Material does, instead of growing over the field. */
  .field[data-look="android"] .label:not(.hidden) {
    flex-wrap: nowrap;
    overflow: hidden;
    white-space: nowrap;
  }

  .field[data-look="android"] .label:not(.hidden) :global([data-type="label"]) {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* At rest the label stands where the text goes: body size, regular weight. */
  .field[data-look="android"] .label:not(.hidden) :global([data-type="label"]) {
    font-size: var(--wp-type-body-size);
    font-weight: 400;
    line-height: var(--wp-type-body-line);
  }

  .field[data-look="android"][data-floated] .label:not(.hidden) {
    inset-block-start: 0;
  }

  .field[data-look="android"][data-floated] .label:not(.hidden) :global([data-type="label"]) {
    font-size: var(--wp-type-caption-size);
    line-height: var(--wp-type-caption-line);
  }

  .field[data-look="android"][data-focused]:not([data-error]) .label {
    color: var(--wp-accent);
  }

  /* The label sits on the border. The outline has a gap as wide as the label,
     so no line of the border (or of the focus outline) crosses the text. */
  .field[data-look="android"][data-floated]:not([data-pill], [data-label-hidden]) .outline {
    --wp-notch-start: calc(var(--wp-space-300) - var(--wp-space-050));
    --wp-notch-band: calc(var(--wp-type-caption-line) / 2);
    mask-image:
      linear-gradient(black 0 0),
      linear-gradient(
        to right,
        black var(--wp-notch-start),
        transparent var(--wp-notch-start) calc(var(--wp-notch-start) + var(--wp-notch-width)),
        black calc(var(--wp-notch-start) + var(--wp-notch-width))
      );
    mask-size: 100% calc(100% - var(--wp-notch-band)), 100% var(--wp-notch-band);
    mask-position: 0 100%, 0 0;
    mask-repeat: no-repeat;
  }

  .field[data-look="android"][data-floated]:not([data-pill], [data-label-hidden]) .outline:dir(rtl) {
    mask-image:
      linear-gradient(black 0 0),
      linear-gradient(
        to left,
        black var(--wp-notch-start),
        transparent var(--wp-notch-start) calc(var(--wp-notch-start) + var(--wp-notch-width)),
        black calc(var(--wp-notch-start) + var(--wp-notch-width))
      );
  }

  /* The placeholder waits while the label rests where it would be. With no
     visible label (search) it always shows. */
  .field[data-look="android"]:not([data-floated], [data-label-hidden]) .frame :global(.wp-field-input::placeholder) {
    color: transparent;
  }

  /* Search bars: filled on iOS and Android, outlined on the web. */
  .field[data-pill] {
    --wp-field-radius: var(--wp-radius-pill);
  }

  /* The filled search bar (iOS, and M3's search bar, a surface container
     lighter than the page in dark). Focused, the fill deepens a step. */
  .field[data-pill]:is([data-look="ios"], [data-look="android"]) {
    --wp-field-fill: color-mix(in srgb, var(--wp-sys-text-primary) 8%, transparent);
    --wp-field-fill-hover: color-mix(in srgb, var(--wp-field-fill), var(--wp-sys-text-primary) 6%);
    --wp-edge-rest: transparent;
    --wp-edge-hover: transparent;
    --wp-edge-focus: transparent;
    --wp-edge-focus-extra: 0px;
  }

  .field[data-pill][data-focused]:is([data-look="ios"], [data-look="android"]) {
    --wp-field-fill: color-mix(in srgb, var(--wp-sys-text-primary) 12%, transparent);
  }

  /* States */
  .field[data-error] {
    --wp-edge-rest: var(--wp-sys-status-danger-fg);
    --wp-edge-hover: var(--wp-sys-status-danger-fg);
    --wp-edge-focus: var(--wp-sys-status-danger-fg);
    --wp-edge-focus-extra: 1px;
  }

  .field[data-error] .outline {
    box-shadow: inset 0 0 0 1px var(--wp-sys-status-danger-fg);
  }

  .field[data-error] .label {
    color: var(--wp-sys-status-danger-fg);
  }

  /* The Android keyboard focus: a thicker outline in the focus colour. */
  .field[data-look="android"][data-ring]:not([data-pill]) {
    --wp-edge-focus: var(--wp-sys-focus-ring);
    --wp-edge-focus-extra: var(--wp-border-frame-chip);
  }

  .field[data-readonly] {
    --wp-field-fill: transparent;
    --wp-edge-rest: var(--wp-sys-border-subtle);
  }

  .field[data-disabled] {
    --wp-field-fill: color-mix(in srgb, var(--wp-sys-text-primary) 5%, transparent);
    --wp-edge-rest: var(--wp-sys-border-subtle);
  }

  .field[data-look="ios"][data-disabled] {
    --wp-edge-rest: transparent;
  }

  .field[data-disabled] .frame,
  .field[data-disabled] .label,
  .field[data-disabled] .frame :global(.wp-field-input),
  .field[data-disabled] .frame :global(.wp-field-affix) {
    color: var(--wp-sys-text-disabled);
  }

  .field[data-disabled] .frame {
    cursor: not-allowed;
  }

  /* Supporting and error text */
  .support {
    display: grid;
    /* One column that may be narrower than a long word, so the text wraps. */
    grid-template-columns: minmax(0, 1fr);
    padding-inline: var(--wp-space-300);
  }

  .error,
  .line {
    margin-block-start: var(--wp-space-100);
  }

  .error {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-100);
    color: var(--wp-sys-status-danger-fg);
  }

  /* Labels and helper lines are flex items: without this they never shrink
     below their longest word, and a long German word runs out of a narrow
     column instead of wrapping. */
  .field :global(.text),
  .line :global(.text),
  .errors :global(.text) {
    min-inline-size: 0;
  }

  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .aside {
    flex: none;
    margin-inline-start: auto;
    color: var(--wp-sys-text-secondary);
    white-space: nowrap;
  }

  @media (forced-colors: active) {
    .outline {
      border-color: CanvasText;
    }
  }
</style>
