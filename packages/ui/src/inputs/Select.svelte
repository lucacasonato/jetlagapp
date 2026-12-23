<!--
  Choose one item from a list (04 §5.2). By default it is the platform's own
  select: the iOS picker menu, the Android dropdown, a listbox on the web,
  with their accessibility for free. With `searchable` it is a combobox: type
  to filter, the arrow keys move, Enter picks, Escape closes. The label is
  always visible. Like TextField, it has supporting text and an error.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { filterOptions, moveActive, optionId } from "./combobox.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import { describedBy, fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";
  import Listbox from "./Listbox.svelte";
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
  const listId = `${baseId}-list`;
  const labelId = `${baseId}-label`;

  const selected = $derived(options.find((option) => option.value === value));
  const selectedText = $derived(selected === undefined ? "" : messages.resolve(selected.label));
  const placeholderText = $derived(messages.resolve(placeholder ?? controlRef("choose")));
  const described = $derived(
    describedBy(ids, { supporting: supportingText !== undefined, error: error !== undefined }),
  );

  function choose(next: string): void {
    value = next;
    onChange?.(next);
  }

  // Searchable
  let focused = $state(false);
  let dismissed = $state(false);
  let query = $state("");
  let editing = $state(false);
  let active = $state(-1);

  const filtered = $derived(
    filterOptions(
      options.map((option) => ({ option, text: messages.resolve(option.label) })),
      editing ? query : "",
    ).map(({ option }) => ({ id: option.value, label: option.label, disabled: option.disabled ?? false })),
  );
  const open = $derived(searchable && focused && !dismissed);
  const shownText = $derived(editing ? query : selectedText);

  function pick(id: string): void {
    choose(id);
    editing = false;
    dismissed = true;
    active = -1;
  }

  function keydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        dismissed = false;
        active = moveActive(active, filtered.length, event.key);
        break;
      case "Enter": {
        const chosen = open ? filtered[active] : undefined;
        if (chosen !== undefined) {
          event.preventDefault();
          pick(chosen.id);
        }
        break;
      }
      case "Escape":
        if (open) {
          event.preventDefault();
          dismissed = true;
          editing = false;
        }
        break;
    }
  }
</script>

<FieldShell {label} {ids} {supportingText} {error} {required} {disabled} floated>
  {#if searchable}
    <input
      class="wp-field-input"
      id={ids.control}
      dir="auto"
      type="text"
      role="combobox"
      autocomplete="off"
      aria-autocomplete="list"
      aria-expanded={open && filtered.length > 0}
      aria-controls={open && filtered.length > 0 ? listId : undefined}
      aria-activedescendant={open && active >= 0 ? optionId(listId, active) : undefined}
      aria-invalid={error === undefined ? undefined : true}
      aria-describedby={described}
      {disabled}
      {required}
      placeholder={placeholderText}
      value={shownText}
      onfocus={() => {
        focused = true;
        dismissed = false;
      }}
      onblur={() => {
        focused = false;
        editing = false;
      }}
      oninput={(event) => {
        query = event.currentTarget.value;
        editing = true;
        dismissed = false;
        active = -1;
      }}
      onkeydown={keydown}
    />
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
  <div class="anchor">
    <VisuallyHidden id={labelId}><Text msg={label} /></VisuallyHidden>
    {#if open}
      <Listbox
        id={listId}
        labelledby={labelId}
        options={filtered}
        {active}
        selectedId={value}
        onSelect={pick}
        empty={controlRef("noMatches")}
      />
    {/if}
  </div>
{/if}

<style>
  .chevron {
    display: inline-flex;
    pointer-events: none;
  }

  /* The popup is placed under the field by the anchor, which has no box. */
  .anchor {
    position: relative;
    block-size: 0;
  }

  :global(select.wp-field-input) {
    cursor: pointer;
    text-overflow: ellipsis;
  }
</style>
