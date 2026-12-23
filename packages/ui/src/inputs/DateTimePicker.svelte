<!--
  A date, a time or both, for the game day and the end of the game
  (04 §5.2). Values are Temporal: `PlainDate`, `PlainTime` or, for `datetime`,
  a `ZonedDateTime`. In `datetime` mode the wall time is read and written in
  `timeZone`, which defaults to the game's time zone, and the zone is shown
  next to the field ("Europe/Zurich"), so everyone sets the same moment.
  `min` and `max` have the same type as the value.

  This is the web picker: the platform's own `date`, `time` and
  `datetime-local` inputs. The native shells open the system pickers through
  the bridge (TODO(NAT-07a): UIDatePicker and the Material pickers, values as
  RFC 9557 strings). The props do not change.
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

<FieldShell
  label={props.label}
  {ids}
  supportingText={props.supportingText}
  error={props.error}
  required={props.required ?? false}
  disabled={props.disabled ?? false}
  floated
>
  <input
    class="wp-field-input"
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
  {#if props.mode === "datetime"}
    <span class="wp-field-affix chip">
      <Text msg={userText(zone)} role="caption" tone="inherit" />
    </span>
  {/if}
</FieldShell>

<style>
  .chip {
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }
</style>
