<!--
  A length of time: a rest period, a custom duration (04 §5.2). The value is
  a Temporal.Duration. One number field for each of `fields` (hours, minutes,
  seconds); each is a spinbutton named with its unit ("hours"), and the unit
  also shows as a short suffix. Only the first field is unbounded: 75 minutes
  shown as hours and minutes is 1 and 15. `min` and `max` are durations; a
  value outside them is moved to the nearest bound.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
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
  } from "./duration.ts";
  import { describedBy, fieldIds } from "./field.ts";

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
  const baseId = $props.id();
  const ids = fieldIds(baseId);
  const shown = $derived((["h", "m", "s"] as const).filter((f) => fields.includes(f)));

  // What the user typed, kept apart from the value so an emptied field can be empty.
  let drafts = $state<Partial<Record<DurationField, string>>>({});
  const parts = $derived(splitSeconds(totalSeconds(value), fields));

  function textOf(field: DurationField): string {
    return drafts[field] ?? String(parts[field]);
  }

  function edit(field: DurationField, raw: string): void {
    drafts[field] = raw;
    const next = { ...parts };
    for (const f of shown) {
      const typed = f === field ? raw : drafts[f];
      const n = typed === undefined ? parts[f] : Number.parseInt(typed, 10);
      next[f] = Number.isFinite(n) && n > 0 ? n : 0;
    }
    const seconds = clampSeconds(partsToSeconds(next), min, max);
    onChange?.(fromParts(splitSeconds(seconds, fields)));
  }

  function settle(): void {
    drafts = {};
  }
</script>

<fieldset class="duration" {disabled} aria-describedby={describedBy(ids, {
  supporting: supportingText !== undefined,
  error: error !== undefined,
})}>
  <legend class="legend"><Text msg={label} role="label" tone="secondary" /></legend>
  <div class="fields" dir="ltr">
    {#each shown as field (field)}
      <label class="unit">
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
          onblur={settle}
        />
        <span class="suffix" aria-hidden="true">
          <Text msg={userText(unitLabel(messages.locale, field, "narrow"))} tone="secondary" />
        </span>
      </label>
    {/each}
  </div>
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
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }

  .legend {
    padding: 0;
  }

  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .unit {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .unit:has(.number:focus-visible) {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .number {
    inline-size: 4ch;
    min-inline-size: 3ch;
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
