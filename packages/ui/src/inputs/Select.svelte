<!--
  Choose one item from a list (04 §5.2). By default it is the platform's own
  select: the iOS picker menu, the Android dropdown, a listbox on the web,
  with their accessibility for free. With `searchable` (a long list, such as
  the time zones) the field is a button that opens a `SearchOverlay`: type to
  filter, the arrow keys move, Enter picks, Escape closes. The list is never
  drawn in the page. The label is always visible. Like TextField, it has
  supporting text and an error.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { controlRef } from "../context/control-messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { primeKeyboard } from "../overlays/keyboard-primer.ts";
  import SearchOverlay from "../overlays/SearchOverlay.svelte";
  import ControlGlyph from "./ControlGlyph.svelte";
  import { describedBy, fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";
  import { type SearchItem, searchText } from "./search.ts";
  import type { ChoiceOption } from "./types.ts";

  interface Props {
    label: TextContent;
    options: readonly ChoiceOption[];
    value?: string | undefined;
    placeholder?: TextContent | undefined;
    supportingText?: TextContent | undefined;
    error?: TextContent | undefined;
    searchable?: boolean;
    disabled?: boolean;
    required?: boolean;
    onChange?: ((value: string) => void) | undefined;
  }

  let {
    label,
    options,
    value = $bindable(),
    placeholder,
    supportingText,
    error,
    searchable = false,
    disabled = false,
    required = false,
    onChange,
  }: Props = $props();

  const messages = getMessagesContext();
  const baseId = $props.id();
  const ids = fieldIds(baseId);

  const selected = $derived(options.find((option) => option.value === value));
  const selectedText = $derived(selected === undefined ? "" : messages.resolve(selected.label));
  const placeholderText = $derived(messages.resolve(placeholder ?? controlRef("choose")));
  const described = $derived(
    describedBy(ids, { supporting: supportingText !== undefined, error: error !== undefined }),
  );

  const haptics = useHaptics();

  function choose(next: string): void {
    if (next !== value) haptics.selection();
    value = next;
    onChange?.(next);
  }

  // Searchable: the field is a button that opens a search overlay, where
  // the list is. This control is the overlay's controller: it filters.
  let searching = $state(false);
  let query = $state("");
  let trigger = $state<HTMLButtonElement>();

  const items = $derived.by((): SearchItem[] =>
    options.map((option) => ({
      id: option.value,
      label: option.label,
      detail: option.description,
      icon: option.icon,
      selected: option.value === value,
      disabled: option.disabled ?? false,
    }))
  );
  const results = $derived(
    searchText(items, (item) => messages.resolve(item.label), query),
  );

  function openSearch(): void {
    if (disabled) return;
    if (trigger !== undefined) primeKeyboard(trigger);
    query = "";
    searching = true;
  }
</script>

<FieldShell {label} {ids} {supportingText} {error} {required} {disabled} floated>
  {#if searchable}
    <button
      bind:this={trigger}
      type="button"
      class="wp-field-input trigger"
      data-empty={selected === undefined || undefined}
      id={ids.control}
      aria-haspopup="dialog"
      aria-labelledby={`${baseId}-name ${ids.control}`}
      aria-describedby={described}
      {disabled}
      onclick={openSearch}
    >{selected === undefined ? placeholderText : selectedText}</button>
    <VisuallyHidden id={`${baseId}-name`}><Text msg={label} /></VisuallyHidden>
    <span class="wp-field-affix chevron"><ControlGlyph name="chevronDown" /></span>
  {:else}
    <select
      class="wp-field-input"
      id={ids.control}
      {disabled}
      {required}
      aria-invalid={error === undefined ? undefined : true}
      aria-describedby={described}
      onchange={(event) => choose(event.currentTarget.value)}
    >
      <option value="" disabled selected={selected === undefined} hidden={required}>{placeholderText}</option>
      {#each options as option (option.value)}
        <option value={option.value} selected={option.value === value} disabled={option.disabled}>
          {messages.resolve(option.label)}
        </option>
      {/each}
    </select>
    <span class="wp-field-affix chevron"><ControlGlyph name="chevronDown" /></span>
  {/if}
</FieldShell>

{#if searchable}
  <SearchOverlay
    bind:open={searching}
    {label}
    placeholder={label}
    {query}
    onQuery={(next) => (query = next)}
    suggestions={[{ id: "all", items }]}
    {results}
    empty={controlRef("noMatches")}
    onPick={choose}
  />
{/if}

<style>
  .chevron {
    display: inline-flex;
    pointer-events: none;
  }

  .trigger {
    overflow: hidden;
    white-space: nowrap;
    text-align: start;
    cursor: pointer;
  }

  .trigger[data-empty] {
    color: var(--wp-sys-text-tertiary);
  }

  .trigger:disabled {
    cursor: not-allowed;
  }

  :global(select.wp-field-input) {
    cursor: pointer;
    text-overflow: ellipsis;
  }
</style>
