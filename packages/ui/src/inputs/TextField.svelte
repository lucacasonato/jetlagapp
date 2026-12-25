<!--
  A single line of text (04 §5.2). The label is always visible. `supportingText`
  and `error` sit under the field and are tied to it for assistive technology.
  An error is also shown with an icon and its text, never colour alone.
  `prefix` and `suffix` are fixed texts around the value ("@", "kg").

  iOS: a rounded filled field, label above. Android: an outlined field with a
  floating label. Web: an outlined field, label above.
-->
<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import { describedBy, fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";

  interface Props {
    label: TextContent;
    /** What the user typed. User text: it is never translated. */
    value?: string;
    placeholder?: TextContent | undefined;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    prefix?: TextContent | undefined;
    suffix?: TextContent | undefined;
    clearable?: boolean;
    type?: "text" | "email" | "tel" | "number" | "search";
    /** An HTML `autocomplete` token, such as `email` or `one-time-code`. */
    autocomplete?: HTMLInputAttributes["autocomplete"];
    inputmode?: "text" | "numeric" | "decimal" | "tel" | "email" | "search" | "url" | undefined;
    enterkeyhint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send" | undefined;
    maxlength?: number | undefined;
    disabled?: boolean;
    readonly?: boolean;
    required?: boolean;
    onInput?: ((value: string) => void) | undefined;
    onSubmit?: ((value: string) => void) | undefined;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    value = $bindable(""),
    placeholder,
    supportingText,
    error,
    prefix,
    suffix,
    clearable = false,
    type = "text",
    autocomplete,
    inputmode,
    enterkeyhint,
    maxlength,
    disabled = false,
    readonly = false,
    required = false,
    onInput,
    onSubmit,
    element = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const baseId = $props.id();
  const ids = fieldIds(baseId);
  let focused = $state(false);

  const floated = $derived(focused || value !== "" || placeholder !== undefined);
  const canClear = $derived(clearable && value !== "" && !disabled && !readonly);

  function clear(): void {
    value = "";
    onInput?.("");
    element?.focus();
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && onSubmit !== undefined) onSubmit(value);
  }
</script>

<FieldShell {label} {ids} {supportingText} {error} {required} {disabled} {readonly} {floated}>
  {#if prefix !== undefined}
    <span class="wp-field-affix"><Text msg={prefix} tone="inherit" /></span>
  {/if}
  <input
    bind:this={element}
    bind:value
    class="wp-field-input"
    id={ids.control}
    dir="auto"
    {type}
    {autocomplete}
    {inputmode}
    {enterkeyhint}
    {maxlength}
    {disabled}
    {readonly}
    {required}
    placeholder={placeholder === undefined ? undefined : messages.resolve(placeholder)}
    aria-invalid={error === undefined ? undefined : true}
    aria-describedby={describedBy(ids, {
      supporting: supportingText !== undefined,
      error: error !== undefined,
    })}
    onfocus={() => (focused = true)}
    onblur={() => (focused = false)}
    oninput={() => onInput?.(value)}
    onkeydown={keydown}
  />
  {#if canClear}
    <span class="wp-field-affix" data-button>
      <Pressable label={controlRef("clear")} radius="pill" onPress={clear}>
        <span class="clear"><ControlGlyph name="close" /></span>
      </Pressable>
    </span>
  {/if}
  {#if suffix !== undefined}
    <span class="wp-field-affix"><Text msg={suffix} tone="inherit" /></span>
  {/if}
</FieldShell>

<style>
  /* Smaller than the frame, so the clear button appearing never makes the
     field taller. The hit area still reaches the minimum target size. */
  .clear {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
  }

  /* The browser's own clear button would be a second one. */
  :global(.wp-field-input::-webkit-search-cancel-button),
  :global(.wp-field-input::-webkit-search-decoration) {
    appearance: none;
  }

  :global(.wp-field-input[type="number"]) {
    appearance: textfield;
    -moz-appearance: textfield;
  }
</style>
