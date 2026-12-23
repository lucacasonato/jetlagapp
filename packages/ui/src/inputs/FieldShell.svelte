<!--
  The frame shared by the text inputs and Select (04 §5.2): the label, the
  bordered box that holds the control, and the supporting or error text under
  it. The label is always visible (never placeholder-only). Where it sits
  depends on the look: above the box (iOS, web) or inside the border and
  floating up when the field has focus or a value (Android).

  The control is in `children`. Give it the class `wp-field-input` to take the
  shared input styles, and the ids from `fieldIds`. The error sits in a polite
  live region, so an error that appears is read.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { FieldIds } from "./field.ts";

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
    /** A fully rounded box, for search bars. */
    pill?: boolean;
    /** The label stays in the page for assistive technology only. */
    labelHidden?: boolean;
    /** Shown after the supporting text, at the end of the line (a counter). */
    aside?: Snippet | undefined;
    children: Snippet;
  }

  const {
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
    children,
  }: Props = $props();

  const look = useLook();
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
>
  <div class="box">
    <label class={["label", labelHidden && "hidden"]} for={ids.control}>
      <Text msg={label} role="label" tone="inherit" />
      {#if required}
        <span class="required" aria-hidden="true">
          <Text msg={controlRef("required")} role="caption" tone="inherit" />
        </span>
      {/if}
    </label>
    <div class="frame">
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
    --wp-field-edge: var(--wp-sys-border-default);
    --wp-field-radius: var(--wp-radius-md);
    --wp-field-fill: var(--wp-field-surface, var(--wp-sys-surface-raised));
    display: grid;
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

  .frame {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-field-edge);
    border-radius: var(--wp-field-radius);
    background: var(--wp-field-fill);
    color: var(--wp-sys-text-primary);
    transition:
      border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .frame:has(:global(.wp-field-input:focus-visible)),
  .frame:has(:global(.wp-field-focus:focus-visible)) {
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
    flex: none;
    color: var(--wp-sys-text-secondary);
  }

  /* States */
  .field[data-error] {
    --wp-field-edge: var(--wp-sys-status-danger-fg);
  }

  .field[data-error] .frame {
    box-shadow: inset 0 0 0 1px var(--wp-sys-status-danger-fg);
  }

  .field[data-error] .label {
    color: var(--wp-sys-status-danger-fg);
  }

  .field[data-readonly] {
    --wp-field-fill: transparent;
    --wp-field-edge: var(--wp-sys-border-subtle);
  }

  .field[data-disabled] {
    --wp-field-fill: var(--wp-sys-surface-sunken);
    --wp-field-edge: var(--wp-sys-border-subtle);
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

  /* iOS: a rounded, filled field with the label above. */
  .field[data-look="ios"] {
    --wp-field-radius: var(--wp-radius-lg);
    --wp-field-fill: var(--wp-sys-surface-sunken);
  }

  .field[data-look="ios"][data-disabled] {
    --wp-field-fill: var(--wp-sys-surface-sunken);
  }

  /* Android: an outlined field with a floating label on the border. */
  .field[data-look="android"] {
    --wp-field-radius: var(--wp-radius-xs);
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

  /* The label sits on the border and cuts it: half over the page, half over the field. */
  .field[data-look="android"][data-floated] .label:not(.hidden) {
    inset-block-start: 0;
    background: linear-gradient(to bottom, transparent 50%, var(--wp-field-fill) 50%);
  }

  .field[data-look="android"][data-floated] .label:not(.hidden) :global([data-type="label"]) {
    font-size: var(--wp-type-caption-size);
    line-height: var(--wp-type-caption-line);
  }

  .field[data-look="android"]:not([data-floated]) .frame :global(.wp-field-input::placeholder) {
    color: transparent;
  }

  .field[data-look][data-pill] {
    --wp-field-radius: var(--wp-radius-pill);
  }

  /* Supporting and error text */
  .support {
    display: grid;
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

  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .aside {
    margin-inline-start: auto;
    color: var(--wp-sys-text-secondary);
  }

  @media (forced-colors: active) {
    .frame {
      border-color: CanvasText;
    }
  }
</style>
