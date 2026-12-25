<!--
  Search over a catalog: questions, stations, places (04 §5.2). `onSubmit`
  runs on Enter. With `suggestions` it is a combobox: the field keeps the
  focus, the arrow keys move through the list, Enter picks the active one,
  Escape closes the list (a second Escape clears). A screen reader hears how
  many suggestions there are.

  `label` names the field for assistive technology. It is not drawn: a search
  field is a magnifier and a placeholder by platform convention.
  iOS: a grey rounded bar with no border and a Cancel button while it has
  focus or text. Android: a filled bar; while it has focus or text the
  magnifier becomes a back arrow (which leaves the search), and there is no
  Cancel. Web: an outlined field.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import { useLook } from "../context/look.ts";
  import ButtonFace from "../actions/ButtonFace.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { type ListboxOption, moveActive, optionId } from "./combobox.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import { fieldIds } from "./field.ts";
  import FieldShell from "./FieldShell.svelte";
  import Listbox from "./Listbox.svelte";

  interface Props {
    label: TextContent;
    value?: string;
    placeholder?: TextContent | undefined;
    suggestions?: readonly ListboxOption[];
    onSelect?: ((id: string) => void) | undefined;
    onSubmit?: ((value: string) => void) | undefined;
    onInput?: ((value: string) => void) | undefined;
    /** The iOS Cancel button was pressed. */
    onCancel?: (() => void) | undefined;
    disabled?: boolean;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    value = $bindable(""),
    placeholder,
    suggestions = [],
    onSelect,
    onSubmit,
    onInput,
    onCancel,
    disabled = false,
    element = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const baseId = $props.id();
  const ids = fieldIds(baseId);
  const listId = `${baseId}-list`;
  const labelId = `${baseId}-label`;

  let focused = $state(false);
  let dismissed = $state(false);
  let active = $state(-1);
  // A press on Cancel takes the focus from the field first. It stays until the click.
  let cancelling = $state(false);

  const open = $derived(focused && !dismissed && value !== "" && suggestions.length > 0);
  const engaged = $derived(focused || cancelling || value !== "");
  const showCancel = $derived(look.value === "ios" && engaged);
  const showBack = $derived(look.value === "android" && engaged);

  function clear(): void {
    value = "";
    onInput?.("");
    element?.focus();
  }

  function pick(id: string): void {
    dismissed = true;
    active = -1;
    onSelect?.(id);
  }

  function cancel(): void {
    cancelling = false;
    value = "";
    onInput?.("");
    element?.blur();
    onCancel?.();
  }

  function keydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        if (suggestions.length === 0) return;
        event.preventDefault();
        dismissed = false;
        active = moveActive(active, suggestions.length, event.key);
        break;
      case "Enter": {
        const chosen = open ? suggestions[active] : undefined;
        if (chosen !== undefined) {
          event.preventDefault();
          pick(chosen.id);
        } else {
          onSubmit?.(value);
        }
        break;
      }
      case "Escape":
        if (open) dismissed = true;
        else if (value !== "") clear();
        break;
    }
  }

  function input(): void {
    dismissed = false;
    active = -1;
    onInput?.(value);
  }
</script>

<div class="search">
  <div class="wrap">
    <FieldShell {label} {ids} {disabled} labelHidden pill floated={false}>
      {#if showBack}
        <!-- The press moves the focus off the field, which would swap the arrow back before the click. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span class="wp-field-affix" data-button onpointerdown={() => (cancelling = true)}>
          <Pressable label={controlRef("back")} radius="pill" onPress={cancel}>
            <span class="glyph-box"><ControlGlyph name="arrowBack" /></span>
          </Pressable>
        </span>
      {:else}
        <span class="wp-field-affix glyph-box"><ControlGlyph name="search" /></span>
      {/if}
      <input
        bind:this={element}
        bind:value
        class="wp-field-input"
        id={ids.control}
        dir="auto"
        type="search"
        role="combobox"
        enterkeyhint="search"
        autocomplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optionId(listId, active) : undefined}
        {disabled}
        placeholder={placeholder === undefined ? undefined : messages.resolve(placeholder)}
        onfocus={() => {
          focused = true;
          cancelling = false;
        }}
        onblur={() => (focused = false)}
        oninput={input}
        onkeydown={keydown}
      />
      {#if value !== "" && !disabled}
        <span class="wp-field-affix" data-button>
          <Pressable label={controlRef("clear")} radius="pill" onPress={clear}>
            <span class="clear"><ControlGlyph name="close" /></span>
          </Pressable>
        </span>
      {/if}
    </FieldShell>
    <!-- The label of the list is the label of the field. -->
    <VisuallyHidden id={labelId}><Text msg={label} /></VisuallyHidden>
    {#if open}
      <Listbox
        id={listId}
        labelledby={labelId}
        options={suggestions}
        {active}
        onSelect={pick}
      />
    {/if}
    <VisuallyHidden>
      <span role="status">
        {#if open}
          <Text msg={controlRef("searchResults", { count: suggestions.length })} />
        {/if}
      </span>
    </VisuallyHidden>
  </div>
  {#if showCancel}
    <!-- The press moves the focus off the field, which would remove the button before the click. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span class="cancel" onpointerdown={() => (cancelling = true)}>
      <ButtonFace label={controlRef("cancel")} variant="tertiary" onPress={cancel} />
    </span>
  {/if}
</div>

<style>
  .search {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .wrap {
    position: relative;
    flex: 1;
    min-inline-size: 0;
  }

  .cancel {
    display: contents;
  }

  /* Smaller than the frame, so a button appearing never changes its height.
     The hit area still reaches the minimum target size. */
  .clear,
  .glyph-box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
  }

  :global(.wp-field-input::-webkit-search-cancel-button),
  :global(.wp-field-input::-webkit-search-decoration) {
    appearance: none;
  }
</style>
