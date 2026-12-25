<!--
  A length of time: a rest period, a custom duration (04 §5.2). The value is
  a Temporal.Duration. One number field for each of `fields` (hours, minutes,
  seconds); each is a spinbutton named with its unit ("hours"), and the unit
  also shows as a short suffix. Only the first field is unbounded: 75 minutes
  shown as hours and minutes is 1 and 15. `min` and `max` are durations; a
  value outside them is moved to the nearest bound.

  The fields share one row and shrink with the space, they never stack. On
  iOS each field is a wheel that snaps to a number, like the system's
  countdown picker (TODO(NAT-03): the native shells can open UIDatePicker's
  countdown mode through the bridge; the props do not change).
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import {
    clampSeconds,
    type DurationField,
    fieldMax,
    fromParts,
    partsToSeconds,
    splitSeconds,
    totalSeconds,
    unitLabel,
    wheelMax,
  } from "./duration.ts";
  import DurationWheel from "./DurationWheel.svelte";
  import { describedBy, fieldIds } from "./field.ts";
  import { installFocusModality } from "../a11y/focus-modality.ts";

  interface Props {
    label: TextContent;
    value: Temporal.Duration;
    fields?: readonly DurationField[];
    min?: Temporal.Duration | undefined;
    max?: Temporal.Duration | undefined;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    disabled?: boolean;
    onChange?: ((value: Temporal.Duration) => void) | undefined;
  }

  const {
    label,
    value,
    fields = ["h", "m"],
    min,
    max,
    supportingText,
    error,
    disabled = false,
    onChange,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const baseId = $props.id();
  const ids = fieldIds(baseId);
  const shown = $derived((["h", "m", "s"] as const).filter((f) => fields.includes(f)));
  $effect(() => installFocusModality(document));

  // What the user typed, kept apart from the value so an emptied field can be empty.
  let drafts = $state<Partial<Record<DurationField, string>>>({});
  const parts = $derived(splitSeconds(totalSeconds(value), fields));
  // The field with the focus, and whether it came from the keyboard.
  let focusedField = $state<DurationField>();
  let ring = $state(false);

  function textOf(field: DurationField): string {
    return drafts[field] ?? String(parts[field]);
  }

  function emit(next: Record<DurationField, number>): void {
    const seconds = clampSeconds(partsToSeconds(next), min, max);
    onChange?.(fromParts(splitSeconds(seconds, fields)));
  }

  function edit(field: DurationField, raw: string): void {
    drafts[field] = raw;
    const next = { ...parts };
    for (const f of shown) {
      const typed = f === field ? raw : drafts[f];
      const n = typed === undefined ? parts[f] : Number.parseInt(typed, 10);
      next[f] = Number.isFinite(n) && n > 0 ? n : 0;
    }
    emit(next);
  }

  function setPart(field: DurationField, n: number): void {
    emit({ ...parts, [field]: n });
  }

  function settle(): void {
    drafts = {};
  }

  function focus(field: DurationField): void {
    focusedField = field;
    ring = document.documentElement.getAttribute("data-input") === "keyboard";
  }

  function blur(): void {
    focusedField = undefined;
    ring = false;
    settle();
  }
</script>

<fieldset class="duration" {disabled} data-look={look.value} aria-describedby={describedBy(ids, {
  supporting: supportingText !== undefined,
  error: error !== undefined,
})}>
  <legend class="legend"><Text msg={label} role="label" tone="secondary" /></legend>
  {#if look.value === "ios"}
    <div class="wheels" dir="ltr">
      {#each shown as field (field)}
        <DurationWheel
          label={unitLabel(messages.locale, field, "long")}
          unit={unitLabel(messages.locale, field, "narrow")}
          value={parts[field]}
          max={wheelMax(field, fields, parts[field], max)}
          {disabled}
          onChange={(n) => setPart(field, n)}
        />
      {/each}
    </div>
  {:else}
    <div class="fields" dir="ltr">
      {#each shown as field (field)}
        <label
          class="unit"
          data-error={error !== undefined || undefined}
          data-focused={focusedField === field || undefined}
          data-ring={(focusedField === field && ring) || undefined}
        >
          <input
            class="number"
            type="number"
            inputmode="numeric"
            min="0"
            max={fieldMax(field, fields)}
            step="1"
            value={textOf(field)}
            aria-label={unitLabel(messages.locale, field, "long")}
            aria-invalid={error === undefined ? undefined : true}
            oninput={(event) => edit(field, event.currentTarget.value)}
            onfocus={() => focus(field)}
            onblur={blur}
          />
          <span class="suffix" aria-hidden="true">
            <Text msg={userText(unitLabel(messages.locale, field, "narrow"))} tone="secondary" />
          </span>
        </label>
      {/each}
    </div>
  {/if}
  {#if error !== undefined}
    <div aria-live="polite">
      <div class="error" id={ids.error}><Text msg={error} role="footnote" tone="danger" /></div>
    </div>
  {/if}
  {#if supportingText !== undefined}
    <Text id={ids.supporting} msg={supportingText} role="footnote" tone="secondary" />
  {/if}
</fieldset>

<style>
  .duration {
    display: grid;
    align-content: start;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }

  .legend {
    padding: 0;
  }

  /* One row, whatever the width: the boxes shrink, they do not wrap or stretch. */
  .fields,
  .wheels {
    display: flex;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .fields {
    container-type: inline-size;
  }

  /* The wheels touch, and their selection bands join into one band across
     the picker, as the system's duration picker draws it. */
  .wheels {
    justify-content: center;
    gap: 0;
  }

  .wheels :global(.wheel) {
    max-inline-size: 9rem;
  }

  .wheels :global(.wheel:not(:first-child) .band) {
    border-start-start-radius: 0;
    border-end-start-radius: 0;
  }

  .wheels :global(.wheel:not(:last-child) .band) {
    border-start-end-radius: 0;
    border-end-end-radius: 0;
  }

  .unit {
    position: relative;
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-inline-size: 0;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    transition: border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  @container (max-width: 15rem) {
    .unit {
      padding-inline: var(--wp-space-200);
    }
  }

  @media (hover: hover) {
    .duration:not([disabled]) .unit:not([data-focused]):hover {
      border-color: var(--wp-sys-text-primary);
    }
  }

  .unit[data-error] {
    border-color: var(--wp-sys-status-danger-fg);
    box-shadow: inset 0 0 0 1px var(--wp-sys-status-danger-fg);
  }

  /* A click or tap: the thicker accent outline. The keyboard: the full ring. */
  .unit[data-focused] {
    border-color: var(--wp-accent);
    box-shadow: inset 0 0 0 1px var(--wp-accent);
  }

  .unit[data-error][data-focused] {
    border-color: var(--wp-sys-status-danger-fg);
    box-shadow: inset 0 0 0 1px var(--wp-sys-status-danger-fg);
  }

  .unit[data-ring] {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .number {
    flex: 1 1 3ch;
    inline-size: 3ch;
    min-inline-size: 0;
    margin: 0;
    padding: var(--wp-space-200) 0;
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-primary);
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    font-variant-numeric: var(--wp-font-numeric-tabular);
    text-align: end;
    outline: none;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .suffix {
    flex: none;
  }

  .number::-webkit-outer-spin-button,
  .number::-webkit-inner-spin-button {
    appearance: none;
    margin: 0;
  }

  .duration[disabled] .unit {
    border-color: var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-sunken);
  }

  .duration[disabled] .number {
    color: var(--wp-sys-text-disabled);
  }

  .error {
    display: flex;
    gap: var(--wp-space-100);
  }
</style>
