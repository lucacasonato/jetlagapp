<!--
  Several lines of text (04 §5.2). It grows with its content between
  `minRows` and `maxRows`, then scrolls. With `maxlength` it shows a counter,
  and a screen reader hears "Character limit reached" once, at the limit (the
  counter itself is not announced as it changes). Otherwise it behaves and
  looks like TextField.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import type { TextContent } from "../msg.ts";
  import { describedBy, fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";

  interface Props {
    label: TextContent;
    value?: string;
    placeholder?: TextContent | undefined;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    minRows?: number;
    maxRows?: number;
    maxlength?: number | undefined;
    /** Show the counter. Defaults to on when there is a `maxlength`. */
    counter?: boolean | undefined;
    disabled?: boolean;
    readonly?: boolean;
    required?: boolean;
    onInput?: ((value: string) => void) | undefined;
    element?: HTMLTextAreaElement | undefined;
  }

  let {
    label,
    value = $bindable(""),
    placeholder,
    supportingText,
    error,
    minRows = 3,
    maxRows = 8,
    maxlength,
    counter,
    disabled = false,
    readonly = false,
    required = false,
    onInput,
    element = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const baseId = $props.id();
  const ids = fieldIds(baseId);
  let focused = $state(false);

  const floated = $derived(focused || value !== "" || placeholder !== undefined);
  const showCounter = $derived((counter ?? maxlength !== undefined) && maxlength !== undefined);
  const atLimit = $derived(maxlength !== undefined && value.length >= maxlength);
</script>

{#snippet count()}
  {#if maxlength !== undefined}
    <Text msg={controlRef("counter", { count: value.length, max: maxlength })} role="footnote" numeric tone="inherit" />
  {/if}
{/snippet}

<FieldShell
  {label}
  {ids}
  {supportingText}
  {error}
  {required}
  {disabled}
  {readonly}
  {floated}
  multiline
  aside={showCounter ? count : undefined}
>
  <div
    class="grow"
    data-value={value}
    style:--wp-rows-min={minRows}
    style:--wp-rows-max={maxRows}
  >
    <textarea
      bind:this={element}
      bind:value
      class="wp-field-input"
      id={ids.control}
      dir="auto"
      rows={minRows}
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
    ></textarea>
  </div>
  <VisuallyHidden>
    <span role="status">
      {#if atLimit}
        <Text msg={controlRef("limitReached")} />
      {/if}
    </span>
  </VisuallyHidden>
</FieldShell>

<style>
  /* The textarea sits over a hidden copy of its text, which sets the height. */
  .grow {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .grow::after,
  .grow :global(textarea) {
    grid-area: 1 / 1;
    box-sizing: border-box;
    min-inline-size: 0;
    min-block-size: calc(var(--wp-rows-min) * var(--wp-type-body-line) + 2 * var(--wp-space-200));
    max-block-size: calc(var(--wp-rows-max) * var(--wp-type-body-line) + 2 * var(--wp-space-200));
    padding: var(--wp-space-200) 0;
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .grow::after {
    content: attr(data-value) " ";
    visibility: hidden;
    overflow: hidden;
  }

  .grow :global(textarea) {
    overflow-y: auto;
  }
</style>
