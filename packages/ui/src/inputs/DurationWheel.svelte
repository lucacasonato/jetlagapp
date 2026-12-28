<!--
  One column of the iOS duration picker: a wheel of numbers that snaps to a
  row, like UIDatePicker's countdown timer. Not part of the public API.

  It is a spinbutton for assistive technology: it takes the focus, the arrow
  keys, Page Up/Down, Home and End change the value, and the rows are hidden
  from the accessibility tree. Scrolling or tapping a row changes the value.
-->
<script lang="ts">
  import { useHaptics } from "../context/haptics.ts";

  interface Props {
    /** The name of the unit for assistive technology, "hours". */
    label: string;
    /** The short unit drawn next to the number, "h". */
    unit: string;
    value: number;
    /** The largest number on the wheel. */
    max: number;
    disabled?: boolean;
    onChange: (value: number) => void;
  }

  const { label, unit, value, max, disabled = false, onChange }: Props = $props();

  // A tick for each row the wheel passes, as UIPickerView plays.
  const haptics = useHaptics();
  const LARGE_STEP = 5;
  /** How long a scroll must rest before the wheel settles back on the value. */
  const SETTLE_MS = 140;

  let list = $state<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const rows = $derived(Array.from({ length: max + 1 }, (_, index) => index));

  function rowHeight(): number {
    return list?.querySelector<HTMLElement>("[data-row]")?.offsetHeight || 40;
  }

  function indexAtScroll(): number {
    if (list === undefined) return value;
    return Math.min(max, Math.max(0, Math.round(list.scrollTop / rowHeight())));
  }

  function scrollToValue(): void {
    if (list === undefined || indexAtScroll() === value) return;
    list.scrollTo({ top: value * rowHeight(), behavior: "instant" });
  }

  // A value that changed outside the wheel (the parent clamped it, or the
  // keyboard moved it) moves the wheel.
  $effect(() => {
    void value;
    void max;
    scrollToValue();
  });

  $effect(() => () => clearTimeout(timer));

  function scrolled(): void {
    const index = indexAtScroll();
    if (index !== value) {
      haptics.selection();
      onChange(index);
    }
    // When it stops on a row the parent refused, it goes back to the value.
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (list === undefined) return;
      list.scrollTo({ top: value * rowHeight(), behavior: "instant" });
    }, SETTLE_MS);
  }

  function set(next: number): void {
    onChange(Math.min(max, Math.max(0, next)));
  }

  function keydown(event: KeyboardEvent): void {
    let next: number;
    switch (event.key) {
      case "ArrowUp":
        next = value + 1;
        break;
      case "ArrowDown":
        next = value - 1;
        break;
      case "PageUp":
        next = value + LARGE_STEP;
        break;
      case "PageDown":
        next = value - LARGE_STEP;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = max;
        break;
      default:
        return;
    }
    event.preventDefault();
    set(next);
  }
</script>

<div class="wheel" data-disabled={disabled || undefined}>
  <div class="band" aria-hidden="true"></div>
  <!-- The list is the spinbutton; its rows are decoration. -->
  <div
    class="list"
    bind:this={list}
    role="spinbutton"
    aria-label={label}
    aria-valuenow={value}
    aria-valuemin={0}
    aria-valuemax={max}
    aria-disabled={disabled || undefined}
    tabindex={disabled ? -1 : 0}
    onscroll={scrolled}
    onkeydown={keydown}
  >
    {#each rows as row (row)}
      <!-- A tap on a row is a convenience; the keys do the same. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div
        class="row"
        data-row
        data-selected={row === value || undefined}
        aria-hidden="true"
        onclick={() => !disabled && set(row)}
      >
        <span class="number">{row}</span>
        <span class="unit">{unit}</span>
      </div>
    {/each}
  </div>
</div>

<style>
  .wheel {
    --wp-wheel-row: 2.5rem;
    position: relative;
    flex: 1 1 0;
    min-inline-size: 0;
    block-size: calc(5 * var(--wp-wheel-row));
    border-radius: var(--wp-radius-md);
    isolation: isolate;
  }

  .wheel:has(.list:focus-visible) {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  /* The selected row. */
  .band {
    position: absolute;
    inset-inline: 0;
    inset-block-start: calc(2 * var(--wp-wheel-row));
    block-size: var(--wp-wheel-row);
    border-radius: var(--wp-radius-md);
    /* A wash of the text colour, so the band shows in dark too. */
    background: color-mix(in srgb, var(--wp-sys-text-primary) 8%, transparent);
    z-index: -1;
  }

  .list {
    box-sizing: border-box;
    block-size: 100%;
    padding-block: calc(2 * var(--wp-wheel-row));
    padding-inline: var(--wp-space-200);
    overflow-y: auto;
    overscroll-behavior: contain;
    scroll-snap-type: y mandatory;
    scrollbar-width: none;
    touch-action: pan-y;
    outline: none;
    mask-image: linear-gradient(transparent, black 30%, black 70%, transparent);
  }

  .list::-webkit-scrollbar {
    display: none;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    block-size: var(--wp-wheel-row);
    scroll-snap-align: center;
    scroll-snap-stop: always;
    color: var(--wp-sys-text-secondary);
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    font-variant-numeric: var(--wp-font-numeric-tabular);
    cursor: pointer;
    user-select: none;
  }

  .row[data-selected] {
    color: var(--wp-sys-text-primary);
    font-weight: 600;
  }

  .number {
    min-inline-size: 2ch;
    text-align: end;
  }

  /* Every row keeps room for the unit, so the numbers line up. Only the
     selected row shows it, as the system picker does. */
  .unit {
    visibility: hidden;
    white-space: nowrap;
  }

  .row[data-selected] .unit {
    visibility: visible;
  }

  .wheel[data-disabled] {
    opacity: 0.5;
  }

  .wheel[data-disabled] .list {
    overflow-y: hidden;
    pointer-events: none;
  }
</style>
