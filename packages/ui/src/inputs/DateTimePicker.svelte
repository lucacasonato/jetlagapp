<!--
  A date, a time or both, for the game day and the end of the game
  (04 §5.2). Values are Temporal: `PlainDate`, `PlainTime` or, for `datetime`,
  a `ZonedDateTime`. In `datetime` mode the wall time is read and written in
  `timeZone`, which defaults to the game's time zone, and the zone is shown
  next to the field ("Europe/Zurich"), so everyone sets the same moment.
  `min` and `max` have the same type as the value.

  This uses the platform's own `date`, `time` and `datetime-local` inputs. On
  iOS they open the system date and time pickers. The native shells could
  open them through the bridge instead (TODO(NAT-03): UIDatePicker and the
  Material pickers, values as RFC 9557 strings). The props do not change.
  The zone sits under the field, at the end of the line, so the value keeps
  the whole width of the field.
-->
<script lang="ts">
  import { getGameContext } from "../context/game.ts";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import { describedBy, fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";
  import { fromInputValue, inputType, toInputValue } from "./datetime.ts";

  interface Common {
    label: TextContent;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    disabled?: boolean;
    required?: boolean;
  }

  interface DateProps extends Common {
    mode: "date";
    value?: Temporal.PlainDate | undefined;
    min?: Temporal.PlainDate | undefined;
    max?: Temporal.PlainDate | undefined;
    onChange?: ((value: Temporal.PlainDate) => void) | undefined;
  }

  interface TimeProps extends Common {
    mode: "time";
    value?: Temporal.PlainTime | undefined;
    min?: Temporal.PlainTime | undefined;
    max?: Temporal.PlainTime | undefined;
    onChange?: ((value: Temporal.PlainTime) => void) | undefined;
  }

  interface DateTimeProps extends Common {
    mode: "datetime";
    value?: Temporal.ZonedDateTime | undefined;
    min?: Temporal.ZonedDateTime | undefined;
    max?: Temporal.ZonedDateTime | undefined;
    /** An IANA zone. Defaults to the game's zone, then the device's. */
    timeZone?: string | undefined;
    onChange?: ((value: Temporal.ZonedDateTime) => void) | undefined;
  }

  type Props = DateProps | TimeProps | DateTimeProps;

  const props: Props = $props();

  const game = getGameContext();
  const baseId = $props.id();
  const ids = fieldIds(baseId);

  const zone = $derived(
    (props.mode === "datetime" ? props.timeZone : undefined) ?? game?.timeZone ??
      Temporal.Now.timeZoneId(),
  );
  const text = $derived(toInputValue(props.mode, props.value, zone));
  const minText = $derived(toInputValue(props.mode, props.min, zone));
  const maxText = $derived(toInputValue(props.mode, props.max, zone));

  function change(event: Event & { currentTarget: HTMLInputElement }): void {
    const raw = event.currentTarget.value;
    switch (props.mode) {
      case "date": {
        const value = fromInputValue("date", raw, zone);
        if (value !== undefined) props.onChange?.(value);
        break;
      }
      case "time": {
        const value = fromInputValue("time", raw, zone);
        if (value !== undefined) props.onChange?.(value);
        break;
      }
      case "datetime": {
        const value = fromInputValue("datetime", raw, zone);
        if (value !== undefined) props.onChange?.(value);
        break;
      }
    }
  }
</script>

{#snippet zoneChip()}
  <span class="zone"><Text msg={userText(zone)} role="footnote" tone="secondary" /></span>
{/snippet}

<!-- The zone is a quiet helper line under the field, at the start like any
     supporting text, so the value keeps the whole width. -->
<FieldShell
  label={props.label}
  {ids}
  supportingText={props.supportingText}
  error={props.error}
  required={props.required ?? false}
  disabled={props.disabled ?? false}
  aside={props.mode === "datetime" ? zoneChip : undefined}
  floated
>
  <input
    class="wp-field-input picker"
    data-picker={props.mode === "time" ? "time" : "date"}
    id={ids.control}
    type={inputType(props.mode)}
    value={text}
    min={minText === "" ? undefined : minText}
    max={maxText === "" ? undefined : maxText}
    disabled={props.disabled ?? false}
    required={props.required ?? false}
    aria-invalid={props.error === undefined ? undefined : true}
    aria-describedby={describedBy(ids, {
      supporting: props.supportingText !== undefined,
      error: props.error !== undefined,
    })}
    onchange={change}
  />
</FieldShell>

<style>
  /* The zone line: first under the field, on a line of its own, with the
     supporting text (if any) below it. */
  :global(.line:has(> .aside > .zone)) {
    flex-wrap: wrap;
  }

  :global(.aside:has(> .zone)) {
    flex: 1 0 100%;
    order: -1;
    margin-inline-start: 0;
  }

  /* The browser's own picker button is drawn in a fixed colour that is lost on
     a dark theme. Its shape is kept and its colour comes from the text colour. */
  .picker::-webkit-calendar-picker-indicator {
    box-sizing: border-box;
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
    margin: 0;
    padding: 0;
    background: var(--wp-sys-text-secondary);
    cursor: pointer;
    opacity: 1;
    -webkit-mask: var(--wp-picker-icon) center / contain no-repeat;
    mask: var(--wp-picker-icon) center / contain no-repeat;
  }

  .picker[data-picker="date"] {
    --wp-picker-icon: url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><path d='M5 6h14v14H5zM5 10h14M9 3v4M15 3v4'/></svg>");
  }

  .picker[data-picker="time"] {
    --wp-picker-icon: url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><path d='M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2'/></svg>");
  }

  .picker:disabled::-webkit-calendar-picker-indicator {
    background: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }
</style>
