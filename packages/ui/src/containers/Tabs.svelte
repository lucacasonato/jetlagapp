<!--
  Sections of one page (04 §5.3), such as Hand and Discard. It follows the
  ARIA tabs pattern: a `tablist` of tabs with one in the tab order, the arrow
  keys (mirrored in right-to-left text), Home and End move and select, and
  the selected tab controls a `tabpanel`. The selected tab is marked by an
  indicator and by colour (and by weight on iOS).

  Give the content of each section in `panel`, which gets the selected id.
  Without `panel` the tabs only report the choice, and the page shows the
  content itself.

  iOS look: a segmented pill with a thumb that slides to the selected tab.
  Android and web: an underline indicator that slides; `primary` has the
  stronger one and is as wide as the tab's content. The Android tab has the
  accent colour when selected and a ripple. A tab keeps its width when it is
  selected (a hidden bold copy of the label reserves the room), so nothing
  shifts. When the tabs do not fit they scroll, and the edge fades.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { onMount, type Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Badge from "../display/Badge.svelte";
  import Icon from "../foundations/Icon.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { pixels } from "../overlays/anchored.ts";

  interface Props {
    items: readonly {
      readonly id: string;
      readonly label: TextContent;
      readonly icon?: IconName;
      readonly badge?: number;
    }[];
    value?: string | undefined;
    variant?: "primary" | "secondary";
    /** Names the group of tabs. */
    label?: TextContent | undefined;
    panel?: Snippet<[string]> | undefined;
    onChange?: ((id: string) => void) | undefined;
  }

  let {
    items,
    value = $bindable(),
    variant = "primary",
    label,
    panel,
    onChange,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const base = $props.id();

  const selected = $derived(
    items.some((item) => item.id === value) ? value : items[0]?.id,
  );
  const ios = $derived(theme.look === "ios");
  let list = $state<HTMLElement>();

  function select(id: string): void {
    value = id;
    onChange?.(id);
  }

  function keydown(event: KeyboardEvent): void {
    const index = items.findIndex((item) => item.id === selected);
    const forward = theme.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = theme.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next: number;
    if (event.key === forward) next = (index + 1) % items.length;
    else if (event.key === backward) next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[next];
    if (target === undefined) return;
    select(target.id);
    list?.querySelectorAll<HTMLElement>("[role='tab']")[next]?.focus();
  }

  // The indicator is one element that moves to the selected tab. Its place is
  // measured, so it follows a change of font, language or width.
  let indicator = $state<{ x: number; width: number }>();
  let animate = $state(false);
  let fade = $state<{ start: boolean; end: boolean }>({ start: false, end: false });

  function selectedTab(): HTMLElement | null | undefined {
    return list?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']");
  }

  function measure(): void {
    const tab = selectedTab();
    if (tab === null || tab === undefined) return;
    // Primary tabs of Android and web: the indicator is as wide as the content.
    const inner = !ios && variant === "primary"
      ? tab.querySelector<HTMLElement>(".inner")
      : null;
    const x = tab.offsetLeft + (inner?.offsetLeft ?? 0);
    const width = inner?.offsetWidth ?? tab.offsetWidth;
    if (indicator?.x !== x || indicator.width !== width) indicator = { x, width };
    scrolled();
  }

  function scrolled(): void {
    if (list === undefined) return;
    const max = list.scrollWidth - list.clientWidth;
    const at = Math.abs(list.scrollLeft);
    const next = { start: max > 1 && at > 1, end: max > 1 && at < max - 1 };
    if (next.start !== fade.start || next.end !== fade.end) fade = next;
  }

  $effect(() => {
    // Measure again when what decides the place changes.
    void [selected, items, variant, theme.look];
    measure();
  });

  onMount(() => {
    if (list === undefined) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    for (const tab of list.querySelectorAll("[role='tab']")) observer.observe(tab);
    // The first place is taken without a slide.
    const frame = requestAnimationFrame(() => (animate = true));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  let first = true;
  $effect(() => {
    void selected;
    // A selected tab that is partly out of view is brought in, but not at the
    // start, so the page does not scroll when it opens.
    if (first) {
      first = false;
      return;
    }
    selectedTab()?.scrollIntoView({ inline: "nearest", block: "nearest" });
  });
</script>

<div class="tabs" data-variant={variant} data-look={theme.look}>
  <div class="track">
    <!-- The tab pattern handles arrow keys on the list. -->
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div
      class="list"
      bind:this={list}
      role="tablist"
      aria-label={label === undefined ? undefined : messages.resolve(label)}
      data-fade-start={fade.start || undefined}
      data-fade-end={fade.end || undefined}
      onkeydown={keydown}
      onscroll={scrolled}
    >
      <span
        class="indicator"
        aria-hidden="true"
        data-animate={animate || undefined}
        style:--tab-x={indicator === undefined ? undefined : pixels(indicator.x)}
        style:--tab-w={indicator === undefined ? undefined : pixels(indicator.width)}
        hidden={indicator === undefined}
      ></span>
      {#each items as item (item.id)}
        <button
          type="button"
          class="tab"
          role="tab"
          id={`${base}-tab-${item.id}`}
          aria-selected={item.id === selected}
          aria-controls={panel === undefined ? undefined : `${base}-panel-${item.id}`}
          tabindex={item.id === selected ? 0 : -1}
          data-selected={item.id === selected || undefined}
          onclick={() => select(item.id)}
        >
          <StateLayer look={theme.look} />
          <span class="inner">
            {#if item.icon !== undefined}<Icon name={item.icon} size="md" />{/if}
            <!-- The selected label is bold on iOS. The hidden copies of both styles
                 keep the room for each, so the tab does not change width when
                 selected. -->
            <span class="label">
              {#if ios}
                <span class="ghost" aria-hidden="true">
                  <Text msg={item.label} role="label" tone="inherit" />
                </span>
                <span class="ghost" aria-hidden="true">
                  <Text msg={item.label} role="callout" tone="inherit" />
                </span>
              {/if}
              <Text
                msg={item.label}
                role={ios && item.id !== selected ? "callout" : "label"}
                tone="inherit"
              />
            </span>
            {#if item.badge !== undefined}<Badge count={item.badge} />{/if}
          </span>
        </button>
      {/each}
    </div>
  </div>
  {#if panel !== undefined && selected !== undefined}
    <div
      class="panel"
      role="tabpanel"
      id={`${base}-panel-${selected}`}
      aria-labelledby={`${base}-tab-${selected}`}
      tabindex="0"
    >
      {@render panel(selected)}
    </div>
  {/if}
</div>

<style>
  /* Tabs that do not fit scroll. Their content must not widen the page, so
     the content size does not count towards the width of the container. */
  .tabs {
    contain: inline-size;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .track {
    box-sizing: border-box;
    min-inline-size: 0;
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .list {
    position: relative;
    display: flex;
    box-sizing: border-box;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
  }

  .list::-webkit-scrollbar {
    display: none;
  }

  /* Tabs that do not fit scroll, and the edge they continue past fades. */
  .list[data-fade-end] {
    mask-image: linear-gradient(to right, var(--wp-ref-black) calc(100% - var(--wp-space-600)), transparent);
  }

  .list[data-fade-start] {
    mask-image: linear-gradient(to right, transparent, var(--wp-ref-black) var(--wp-space-600));
  }

  .list[data-fade-start][data-fade-end] {
    mask-image: linear-gradient(
      to right,
      transparent,
      var(--wp-ref-black) var(--wp-space-600),
      var(--wp-ref-black) calc(100% - var(--wp-space-600)),
      transparent
    );
  }

  .list[data-fade-end]:dir(rtl) {
    mask-image: linear-gradient(to left, var(--wp-ref-black) calc(100% - var(--wp-space-600)), transparent);
  }

  .list[data-fade-start]:dir(rtl) {
    mask-image: linear-gradient(to left, transparent, var(--wp-ref-black) var(--wp-space-600));
  }

  .list[data-fade-start][data-fade-end]:dir(rtl) {
    mask-image: linear-gradient(
      to left,
      transparent,
      var(--wp-ref-black) var(--wp-space-600),
      var(--wp-ref-black) calc(100% - var(--wp-space-600)),
      transparent
    );
  }

  .tab {
    position: relative;
    display: inline-flex;
    flex: 1 0 auto;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-inline: var(--wp-space-400);
    padding-block: var(--wp-space-100);
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-secondary);
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .tab[data-selected] {
    color: var(--wp-sys-text-primary);
  }

  .tabs[data-look="android"] .tab[data-selected] {
    color: var(--wp-accent);
  }

  .inner {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  /* The live label and both hidden copies share one cell, so the tab is as
     wide as the widest of them. */
  .label {
    display: inline-grid;
    justify-items: center;
  }

  .label > :global(*) {
    grid-area: 1 / 1;
  }

  .ghost {
    visibility: hidden;
  }

  .tab:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  /* The indicator is one element that slides between tabs. Android and web:
     an underline, as wide as the content for primary tabs. The measured
     place is the physical left, so it is placed from the left in
     right-to-left text too. */
  .indicator {
    position: absolute;
    inset-block-end: 0;
    left: 0;
    inline-size: var(--tab-w, 0px);
    block-size: var(--wp-space-050);
    border-radius: var(--wp-radius-pill) var(--wp-radius-pill) 0 0;
    background: var(--wp-accent);
    translate: var(--tab-x, 0px) 0;
    pointer-events: none;
  }

  .indicator[hidden] {
    display: none;
  }

  .indicator[data-animate] {
    transition:
      translate var(--wp-motion-duration-slow) var(--wp-motion-easing-emphasized),
      inline-size var(--wp-motion-duration-slow) var(--wp-motion-easing-emphasized);
  }

  .tabs[data-variant="primary"] .indicator {
    block-size: var(--wp-space-100);
  }

  /* iOS: a segmented pill, with a thumb that slides behind the labels. */
  .tabs[data-look="ios"] .track {
    padding: var(--wp-space-050);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
  }

  .tabs[data-look="ios"] .tab {
    z-index: 1;
    border-radius: var(--wp-radius-pill);
    min-block-size: calc(var(--wp-size-target-min) - var(--wp-space-100));
  }

  .tabs[data-look="ios"] .indicator {
    inset-block: 0;
    block-size: auto;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-1-shadow);
    z-index: 0;
  }

  .panel {
    padding-block-start: var(--wp-space-400);
    outline: none;
  }

  .panel:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-space-050);
  }
</style>
