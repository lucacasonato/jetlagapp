<!--
  Choose one item from a list (04 §5.2). By default it is the platform's own
  select: the iOS picker menu, the Android dropdown, a listbox on the web,
  with their accessibility for free. With `searchable` it is a combobox: type
  to filter, the arrow keys move, Enter picks, Escape closes. The label is
  always visible. Like TextField, it has supporting text and an error.

  On touch (the iOS and Android looks, or a coarse pointer) a searchable
  select is a button that opens a sheet with a search field and the list:
  a popup under a field is lost on a phone, where the keyboard moves the
  page and a list of hundreds (time zones) needs room to scroll.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { controlRef } from "../context/control-messages.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import { useLook } from "../context/look.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import SearchField from "./SearchField.svelte";
  import { pixels, trackPosition } from "../overlays/anchored.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import { parsePlacement, type Side } from "../overlays/position.ts";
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

  const haptics = useHaptics();

  function choose(next: string): void {
    if (next !== value) haptics.selection();
    value = next;
    onChange?.(next);
  }

  // Touch: the list in a sheet.
  const look = useLook();
  const coarse = typeof matchMedia === "function" &&
    matchMedia("(pointer: coarse)").matches;
  const touch = $derived(searchable && (look.value !== "web" || coarse));
  let picking = $state(false);
  let sheetQuery = $state("");
  const sheetOptions = $derived(
    filterOptions(
      options.map((option) => ({ option, text: messages.resolve(option.label) })),
      sheetQuery,
    ).map(({ option }) => option),
  );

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

  // The list is a popup layer, placed under the field and as wide as it, so it
  // is neither clipped by a scrolling parent nor tied to the page's left edge.
  const theme = getOptionalThemeContext();
  const GAP = 4;
  let frame = $state<HTMLElement>();
  let panel = $state<HTMLElement>();
  let position = $state<{ x: number; y: number; side: Side }>();
  let width = $state<number>();

  $effect(() => {
    if (!open || !panel || !frame) return;
    const anchor = frame;
    width = anchor.offsetWidth;
    const stop = trackPosition({
      anchor,
      floating: panel,
      placement: parsePlacement("bottom-start"),
      rtl: theme?.dir === "rtl",
      distance: GAP,
      clearance: 0,
      onPosition: (result) => {
        width = anchor.offsetWidth;
        position = result;
      },
    });
    return stop;
  });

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

<FieldShell bind:frame {label} {ids} {supportingText} {error} {required} {disabled} floated>
  {#if touch}
    <button
      type="button"
      class="wp-field-input picker"
      id={ids.control}
      aria-haspopup="dialog"
      aria-expanded={picking}
      aria-describedby={described}
      data-picker
      {disabled}
      onclick={() => {
        sheetQuery = "";
        picking = true;
      }}
    >
      <span class={["picked", selected === undefined && "placeholder"]}>{selected === undefined ? placeholderText : selectedText}</span>
    </button>
    <span class="wp-field-affix chevron"><ControlGlyph name="chevronDown" /></span>
  {:else if searchable}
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

{#if touch}
  <Sheet bind:open={picking} title={label} size="large" onDismiss={() => (picking = false)}>
    <div class="sheet-picker" data-select-sheet>
      <SearchField
        label={label}
        placeholder={placeholder ?? controlRef("choose")}
        value={sheetQuery}
        onInput={(q) => (sheetQuery = q)}
        onSubmit={(q) => (sheetQuery = q)}
      />
      {#if sheetOptions.length === 0}
        <Text msg={controlRef("noMatches")} tone="secondary" />
      {:else}
        <ul class="choices" aria-label={messages.resolve(label)}>
          {#each sheetOptions as option (option.value)}
            <li>
              <button
                type="button"
                class="choice"
                aria-current={option.value === value ? "true" : undefined}
                disabled={option.disabled}
                onclick={() => {
                  choose(option.value);
                  picking = false;
                }}
              >
                <Text msg={option.label} role="body" tone="inherit" maxLines={1} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </Sheet>
{:else if searchable}
  <VisuallyHidden id={labelId}><Text msg={label} /></VisuallyHidden>
  <!-- The input keeps the focus: the layer does not take it or give it back. -->
  <Overlay {open} tier="popup" moveFocus={false} returnFocus={false}>
    {#snippet content(state)}
      <div
        class="popup"
        bind:this={panel}
        data-state={state.closing ? "closing" : "open"}
        data-side={position?.side}
        data-placed={position !== undefined}
        style:--wp-float-x={position === undefined ? undefined : pixels(position.x)}
        style:--wp-float-y={position === undefined ? undefined : pixels(position.y)}
        style:--wp-float-width={width === undefined ? undefined : pixels(width)}
      >
        <Listbox
          placed
          id={listId}
          labelledby={labelId}
          options={filtered}
          {active}
          selectedId={value}
          onSelect={pick}
          empty={controlRef("noMatches")}
        />
      </div>
    {/snippet}
  </Overlay>
{/if}

<style>
  .chevron {
    display: inline-flex;
    pointer-events: none;
  }

  .popup {
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-float-x, 0) var(--wp-float-y, 0);
    box-sizing: border-box;
    inline-size: var(--wp-float-width, auto);
    max-inline-size: 100%;
    pointer-events: auto;
  }

  .popup[data-placed="false"] {
    opacity: 0;
    pointer-events: none;
  }

  .picker {
    display: flex;
    align-items: center;
    inline-size: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .picked {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .picked.placeholder {
    color: var(--wp-sys-text-secondary);
  }

  .sheet-picker {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .choices {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .choice {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-md);
    background: transparent;
    color: var(--wp-sys-text-primary);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .choice[aria-current="true"] {
    background: var(--wp-sys-role-neutral-container);
    color: var(--wp-sys-role-neutral-on-container);
    font-weight: 600;
  }

  .choice:disabled {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  :global(select.wp-field-input) {
    cursor: pointer;
    text-overflow: ellipsis;
  }
</style>
