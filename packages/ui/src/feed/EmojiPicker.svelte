<!--
  The full reaction picker (03 §6.2): every emoji, a search, the viewer's
  default reactions with an editor, the ones they use most, and Unicode's
  categories with a bar at the bottom that jumps to each.

  - `layout="sheet"`: it lives in a bottom sheet, whose body scrolls. The
    search sticks to the top and the category bar to the bottom.
  - `layout="popover"`: it is a fixed-height panel with a scroller of its own,
    for the anchored picker on the web. The search has focus when it opens.

  The emoji data loads the first time a picker opens (`emoji-data.ts`), so
  the defaults and the most used show at once and the categories follow.

  Keys: the grid is one stop for Tab, and the arrow keys move through it by
  row and column, Home and End go to the first and last emoji. ArrowDown from
  the search goes to the first emoji, Enter there picks the first result.
  Every emoji button is named by its CLDR name. Emoji the viewer already
  reacted with are pressed, and picking one takes it back.

  Edit (next to "Default reactions") turns the defaults into six slots: pick a
  slot, then any emoji to put there. It also offers the skin tone the picker
  uses for people and hands. Changes are kept at once in the reaction prefs.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { untrack } from "svelte";
  import { focusWithoutRing } from "../a11y/focus-modality.ts";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import SearchField from "../inputs/SearchField.svelte";
  import {
    EMOJI_CATEGORIES,
    type EmojiCatalog,
    type EmojiCategory,
    loadEmojiCatalog,
    searchEmoji,
    type SkinTone,
    SKIN_TONES,
    withTone,
  } from "./emoji-data.ts";
  import { frequentlyUsed, replaceDefault, useReactionPrefs } from "./reaction-prefs.ts";

  interface Props {
    /** The emoji the viewer has already reacted with. */
    selected?: readonly string[];
    onPick: (emoji: string) => void;
    layout?: "sheet" | "popover";
  }

  const { selected = [], onPick, layout = "sheet" }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const store = useReactionPrefs();
  const uid = $props.id();

  let prefs = $state.raw(store.value);
  $effect(() => store.subscribe((next) => (prefs = next)));

  let catalog = $state.raw<EmojiCatalog>();
  let failed = $state(false);

  function load(): void {
    failed = false;
    loadEmojiCatalog().then(
      (loaded) => (catalog = loaded),
      () => (failed = true),
    );
  }
  load();

  let query = $state("");
  let editing = $state(false);
  let slot = $state(0);

  const TAB_ICONS: Record<EmojiCategory | "recent", IconName> = {
    recent: "time.clock",
    smileys: "feed.smile",
    animals: "emoji.animals",
    food: "emoji.food",
    activities: "emoji.activities",
    travel: "emoji.travel",
    objects: "emoji.objects",
    symbols: "emoji.symbols",
    flags: "game.flag",
  };
  const TAB_KEYS: Record<EmojiCategory | "recent", string> = {
    recent: "feed.emoji.recent",
    smileys: "feed.emoji.smileys",
    animals: "feed.emoji.animals",
    food: "feed.emoji.food",
    activities: "feed.emoji.activities",
    travel: "feed.emoji.travel",
    objects: "feed.emoji.objects",
    symbols: "feed.emoji.symbols",
    flags: "feed.emoji.flags",
  };
  const TONE_KEYS = [
    "feed.emoji.tone0",
    "feed.emoji.tone1",
    "feed.emoji.tone2",
    "feed.emoji.tone3",
    "feed.emoji.tone4",
    "feed.emoji.tone5",
  ] as const;
  const TABS = ["recent", ...EMOJI_CATEGORIES] as const;
  type Tab = (typeof TABS)[number];
  let current = $state<Tab>("recent");

  interface Cell {
    readonly emoji: string;
    readonly label: string;
  }

  const labelOf = (emoji: string): string => catalog?.byEmoji.get(emoji)?.label ?? emoji;
  const cell = (emoji: string): Cell => ({ emoji, label: labelOf(emoji) });

  const frequent = $derived(frequentlyUsed(prefs, 14).map(cell));
  const results = $derived.by((): Cell[] => {
    if (catalog === undefined || query.trim() === "") return [];
    return searchEmoji(catalog, query).map((entry) => ({
      emoji: withTone(entry, prefs.tone),
      label: entry.label,
    }));
  });
  const searching = $derived(query.trim() !== "");
  const sections = $derived(
    catalog?.sections.map((section) => ({
      category: section.category,
      cells: section.emoji.map((entry) => ({ emoji: withTone(entry, prefs.tone), label: entry.label })),
    })) ?? [],
  );

  // -- picking and editing ---------------------------------------------------

  function choose(emoji: string): void {
    if (editing) {
      store.setDefaults(replaceDefault(prefs.defaults, slot, emoji));
      slot = (slot + 1) % prefs.defaults.length;
      return;
    }
    onPick(emoji);
  }

  function toggleEditing(): void {
    editing = !editing;
    slot = 0;
  }

  // -- keyboard: one roving stop for every emoji in the grid -------------------

  let root = $state<HTMLElement>();
  let ownScroller = $state<HTMLElement>();
  let searchInput = $state<HTMLInputElement>();
  let searchHeight = $state(0);
  let tabsHeight = $state(0);
  /** The `data-key` of the emoji that Tab lands on. */
  let activeKey = $state<string>();

  function cells(): HTMLButtonElement[] {
    return Array.from(root?.querySelectorAll<HTMLButtonElement>("[data-emoji-cell]") ?? []);
  }

  // The first emoji is the stop until another one has had focus, and again
  // when the one that had it is gone (a new search).
  $effect(() => {
    void results;
    void sections;
    void frequent;
    void editing;
    untrack(() => {
      const all = cells();
      if (activeKey === undefined || !all.some((button) => button.dataset["key"] === activeKey)) {
        activeKey = all[0]?.dataset["key"];
      }
    });
  });

  function focusCell(button: HTMLButtonElement | undefined): void {
    if (button === undefined) return;
    activeKey = button.dataset["key"];
    // `scrollIntoView` would also scroll the overlay layer and the popover
    // sideways: only the picker's own scroller moves, and only up and down.
    button.focus({ preventScroll: true });
    reveal(button, "nearest");
  }

  /**
   * Scrolls the picker's scroller (never anything around it) so `element` is
   * in sight below the search and above the category bar, when they stick.
   */
  function reveal(element: HTMLElement, mode: "nearest" | "start"): void {
    const area = scroller();
    if (!area) return;
    const box = area.getBoundingClientRect();
    const target = element.getBoundingClientRect();
    const sticky = layout === "sheet";
    const top = box.top + (sticky ? searchHeight : 0);
    const bottom = box.bottom - (sticky ? tabsHeight : 0);
    if (mode === "start" || target.top < top) {
      area.scrollTop += target.top - top;
    } else if (target.bottom > bottom) {
      area.scrollTop += target.bottom - bottom;
    }
  }

  /** The emoji in the next row up or down whose centre is nearest. */
  function vertical(from: HTMLButtonElement, down: boolean): HTMLButtonElement | undefined {
    const box = from.getBoundingClientRect();
    const centre = box.left + box.width / 2;
    const all = cells();
    const beyond = all.filter((button) => {
      const top = button.getBoundingClientRect().top;
      return down ? top > box.top + 1 : top < box.top - 1;
    });
    if (beyond.length === 0) return undefined;
    const rowTop = down
      ? Math.min(...beyond.map((b) => b.getBoundingClientRect().top))
      : Math.max(...beyond.map((b) => b.getBoundingClientRect().top));
    const row = beyond.filter((b) => Math.abs(b.getBoundingClientRect().top - rowTop) < 1);
    return row.reduce((best, b) => {
      const d = Math.abs(b.getBoundingClientRect().left + b.getBoundingClientRect().width / 2 - centre);
      const e = Math.abs(best.getBoundingClientRect().left + best.getBoundingClientRect().width / 2 - centre);
      return d < e ? b : best;
    });
  }

  function gridKey(event: KeyboardEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.hasAttribute("data-emoji-cell")) return;
    const all = cells();
    const at = all.indexOf(target);
    const rtl = getComputedStyle(target).direction === "rtl";
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "ArrowRight":
        next = all[at + (rtl ? -1 : 1)];
        break;
      case "ArrowLeft":
        next = all[at + (rtl ? 1 : -1)];
        break;
      case "ArrowDown":
        next = vertical(target, true);
        break;
      case "ArrowUp":
        next = vertical(target, false);
        if (next === undefined) {
          event.preventDefault();
          searchInput?.focus();
          return;
        }
        break;
      case "Home":
        next = all[0];
        break;
      case "End":
        next = all[all.length - 1];
        break;
      default:
        return;
    }
    event.preventDefault();
    focusCell(next);
  }

  function searchKey(event: KeyboardEvent): void {
    // Enter picks (the field's submit). Its default would go on to press
    // whatever has focus once the picker has closed.
    if (event.key === "Enter") {
      event.preventDefault();
      return;
    }
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    focusCell(cells()[0]);
  }

  function submitSearch(): void {
    const first = results[0];
    if (first !== undefined) choose(first.emoji);
  }

  // -- the category bar ----------------------------------------------------------

  /** What scrolls: the picker's own scroller, or the sheet's body around it. */
  function scroller(): HTMLElement | undefined {
    if (layout === "popover") return ownScroller ?? undefined;
    let node = root?.parentElement ?? null;
    while (node !== null) {
      const overflow = getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll") return node;
      node = node.parentElement;
    }
    return undefined;
  }

  function headingOf(tab: Tab): HTMLElement | null | undefined {
    return root?.querySelector<HTMLElement>(`[data-section="${tab}"]`);
  }

  function jump(tab: Tab, event: MouseEvent): void {
    query = "";
    current = tab;
    const area = scroller();
    if (tab === "recent") {
      area?.scrollTo({ top: 0 });
    } else {
      const heading = headingOf(tab);
      if (heading) reveal(heading, "start");
    }
    // From the keyboard, focus goes on to the section's first emoji.
    if (event.detail === 0) {
      const section = tab === "recent" ? root : headingOf(tab)?.parentElement;
      focusCell(section?.querySelector<HTMLButtonElement>("[data-emoji-cell]") ?? undefined);
    }
  }

  // The tab of the section at the top of the scroller.
  $effect(() => {
    if (catalog === undefined || searching) return;
    const area = scroller();
    if (!area) return;
    const update = () => {
      const top = area.getBoundingClientRect().top + searchHeight + 8;
      let found: Tab = "recent";
      for (const category of EMOJI_CATEGORIES) {
        const heading = headingOf(category);
        if (heading !== null && heading !== undefined && heading.getBoundingClientRect().top <= top) {
          found = category;
        }
      }
      current = found;
    };
    update();
    area.addEventListener("scroll", update, { passive: true });
    return () => area.removeEventListener("scroll", update);
  });

  let activeTab = $state(0);
  function tabKey(event: KeyboardEvent): void {
    const rtl = !!root && getComputedStyle(root).direction === "rtl";
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    let next: number;
    if (step !== 0) next = activeTab + (rtl ? -step : step);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    else return;
    event.preventDefault();
    activeTab = (next + TABS.length) % TABS.length;
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button")[activeTab]?.focus();
  }

  // On the web the search has focus when the picker opens. On a phone that
  // would raise the keyboard over the emoji.
  $effect(() => {
    if (layout !== "popover" || !searchInput) return;
    const input = searchInput;
    // Like other focus the app moves, it shows the focused field, not the
    // keyboard ring.
    const frame = requestAnimationFrame(() => focusWithoutRing(input));
    return () => cancelAnimationFrame(frame);
  });

  const TONE_SAMPLE = "\u{270B}";
  const TONE_FORMS = ["", "\u{1F3FB}", "\u{1F3FC}", "\u{1F3FD}", "\u{1F3FE}", "\u{1F3FF}"];
</script>

{#snippet grid(list: readonly Cell[], section: string)}
  <div class="grid">
    {#each list as item, index (`${section}:${index}`)}
      <button
        type="button"
        class="cell"
        data-emoji-cell
        data-key="{section}:{index}"
        data-selected={selected.includes(item.emoji) || undefined}
        aria-label={item.label}
        aria-pressed={editing ? undefined : selected.includes(item.emoji)}
        tabindex={activeKey === `${section}:${index}` ? 0 : -1}
        onfocus={() => (activeKey = `${section}:${index}`)}
        onclick={() => choose(item.emoji)}
      >
        <span class="glyph" aria-hidden="true">{item.emoji}</span>
      </button>
    {/each}
  </div>
{/snippet}

<div
  bind:this={root}
  class="picker"
  data-layout={layout}
  data-look={look.value}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="search" bind:offsetHeight={searchHeight} onkeydown={searchKey}>
    <SearchField
      label={{ key: "feed.emoji.search" }}
      placeholder={{ key: "feed.emoji.search" }}
      bind:value={query}
      bind:element={searchInput}
      onSubmit={submitSearch}
    />
  </div>

  <!-- The grid's keys are handled on the scroller, for every emoji in it. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="scroller" bind:this={ownScroller} onkeydown={gridKey}>
    {#if editing || !searching}
      <section class="section" data-section="recent" aria-labelledby="{uid}-defaults">
        <div class="heading-row">
          <h3 class="heading" id="{uid}-defaults"><Text msg={{ key: "feed.emoji.defaults" }} role="label" tone="secondary" /></h3>
          <button type="button" class="edit" aria-expanded={editing} onclick={toggleEditing}>
            <Text msg={{ key: editing ? "feed.emoji.done" : "feed.emoji.edit" }} role="label" tone="inherit" />
          </button>
        </div>
        {#if editing}
          <p class="hint" id="{uid}-hint"><Text msg={{ key: "feed.emoji.editHint" }} role="footnote" tone="secondary" /></p>
          <div class="grid slots" role="group" aria-labelledby="{uid}-defaults" aria-describedby="{uid}-hint">
            {#each prefs.defaults as emoji, index (index)}
              <button
                type="button"
                class="cell slot"
                data-current={slot === index || undefined}
                aria-pressed={slot === index}
                aria-label={messages.resolve({ key: "feed.emoji.slot", params: { position: index + 1, emoji } })}
                onclick={() => (slot = index)}
              >
                <span class="glyph" aria-hidden="true">{emoji}</span>
              </button>
            {/each}
          </div>
          <h4 class="heading" id="{uid}-tone"><Text msg={{ key: "feed.emoji.tone" }} role="label" tone="secondary" /></h4>
          <div class="tones" role="radiogroup" aria-labelledby="{uid}-tone">
            {#each SKIN_TONES as tone (tone)}
              <button
                type="button"
                class="cell tone"
                role="radio"
                aria-checked={prefs.tone === tone}
                aria-label={messages.resolve({ key: TONE_KEYS[tone] })}
                tabindex={prefs.tone === tone ? 0 : -1}
                onclick={() => store.setTone(tone as SkinTone)}
                onkeydown={(event) => {
                  const step = event.key === "ArrowRight" || event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                    ? -1
                    : 0;
                  if (step === 0) return;
                  event.preventDefault();
                  const next = ((tone + step + 6) % 6) as SkinTone;
                  store.setTone(next);
                  (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
                }}
              >
                <span class="glyph" aria-hidden="true">{TONE_SAMPLE}{TONE_FORMS[tone]}</span>
              </button>
            {/each}
          </div>
        {:else}
          {@render grid(prefs.defaults.map(cell), "defaults")}
        {/if}
      </section>
    {/if}
    {#if searching}
      <section class="section" aria-labelledby="{uid}-results">
        <h3 class="heading" id="{uid}-results"><Text msg={{ key: "feed.emoji.results" }} role="label" tone="secondary" /></h3>
        {#if catalog === undefined}
          <p class="state" aria-busy="true"><Text msg={{ key: "common.state.loading" }} role="footnote" tone="secondary" /></p>
        {:else if results.length === 0}
          <p class="state" role="status"><Text msg={{ key: "feed.emoji.noResults" }} role="footnote" tone="secondary" /></p>
        {:else}
          {@render grid(results, "results")}
        {/if}
      </section>
    {:else}
      {#if frequent.length > 0}
        <section class="section" aria-labelledby="{uid}-frequent">
          <h3 class="heading" id="{uid}-frequent"><Text msg={{ key: "feed.emoji.frequent" }} role="label" tone="secondary" /></h3>
          {@render grid(frequent, "frequent")}
        </section>
      {/if}
      {#if failed}
        <div class="state" role="alert">
          <Text msg={{ key: "feed.emoji.loadFailed" }} role="footnote" tone="secondary" />
          <Button label={{ key: "common.action.retry" }} variant="secondary" onPress={load} />
        </div>
      {:else if catalog === undefined}
        <p class="state" aria-busy="true"><Text msg={{ key: "common.state.loading" }} role="footnote" tone="secondary" /></p>
      {:else}
        {#each sections as section (section.category)}
          <section class="section" aria-labelledby="{uid}-{section.category}">
            <h3 class="heading" id="{uid}-{section.category}" data-section={section.category}>
              <Text msg={{ key: TAB_KEYS[section.category] }} role="label" tone="secondary" />
            </h3>
            {@render grid(section.cells, section.category)}
          </section>
        {/each}
      {/if}
    {/if}
  </div>

  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="tabs"
    bind:offsetHeight={tabsHeight}
    role="toolbar"
    aria-label={messages.resolve({ key: "feed.emoji.sections" })}
    onkeydown={tabKey}
  >
    {#each TABS as tab, index (tab)}
      <button
        type="button"
        class="tab"
        aria-label={messages.resolve({ key: TAB_KEYS[tab] })}
        aria-current={!searching && current === tab ? "true" : undefined}
        tabindex={activeTab === index ? 0 : -1}
        disabled={tab !== "recent" && catalog === undefined}
        onfocus={() => (activeTab = index)}
        onclick={(event) => jump(tab, event)}
      >
        <Icon name={TAB_ICONS[tab]} size="sm" />
      </button>
    {/each}
  </div>
</div>

<style>
  /* Phones: seven to a row, emoji about 32 pt, as in WhatsApp. The web
     popover: eight to a row, a little smaller. The chosen emoji sit on a
     soft tint, never a ring. */
  .picker {
    --cell: 3rem;
    --glyph: 2.25rem;
    --columns: 7;
    --chosen: color-mix(in srgb, var(--wp-accent) 18%, transparent);
    --picker-bg: var(--wp-sys-surface-raised);
    --edge: var(--wp-space-400);
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .picker[data-layout="popover"] {
    --cell: 2.25rem;
    --glyph: 1.75rem;
    --columns: 8;
  }

  /* In a sheet the body scrolls: the search and the bar stick to its edges,
     and reach across the sheet's padding. */
  .picker[data-layout="sheet"] .search {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    margin-inline: calc(var(--edge) * -1);
    padding: 0 var(--edge) var(--wp-space-200);
    background: var(--picker-bg);
  }

  .picker[data-layout="sheet"] .tabs {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    margin-inline: calc(var(--edge) * -1);
    /* The sheet pads its content at the bottom: the bar covers that too. */
    margin-block-end: calc(var(--wp-space-600) * -1);
    padding-block-end: calc(var(--wp-space-100) + var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)));
  }

  /* A panel of its own: search, the scroller, the bar. */
  /* Eight columns in a popover; the whole width in a narrow window's sheet. */
  .picker[data-layout="popover"] {
    /* At least eight cells, the scroller's padding and room for a scrollbar
       (no percentage, so a popover sizes to it); a wider sheet's whole width. */
    inline-size: 100%;
    min-inline-size: min(calc(var(--cell) * 8 + var(--wp-space-200) * 2 + 1rem), 100vw - 4rem);
    block-size: min(26rem, 70vh);
  }

  .picker[data-layout="popover"] .search {
    padding-block-end: var(--wp-space-200);
  }

  .picker[data-layout="popover"] .scroller {
    flex: 1;
    min-block-size: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    margin-inline: calc(var(--wp-space-200) * -1);
    padding-inline: var(--wp-space-200);
  }

  .picker[data-layout="popover"] .tabs {
    margin-inline: calc(var(--wp-space-400) * -1);
    margin-block-end: calc(var(--wp-space-400) * -1);
    border-end-start-radius: var(--wp-radius-lg);
    border-end-end-radius: var(--wp-radius-lg);
  }

  .picker[data-layout="popover"][data-look="ios"] .tabs {
    border-end-start-radius: var(--wp-radius-xl);
    border-end-end-radius: var(--wp-radius-xl);
  }

  .section {
    display: grid;
    gap: var(--wp-space-100);
    padding-block-end: var(--wp-space-300);
  }

  .heading-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-block: calc(var(--wp-space-200) * -1);
  }

  .heading-row .heading {
    padding-block-start: 0;
  }

  .heading {
    margin: 0;
    padding-block-start: var(--wp-space-100);
  }

  .picker[data-look="ios"] .heading {
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

  .edit {
    margin: 0;
    padding: var(--wp-space-100) var(--wp-space-200);
    margin-inline-end: calc(var(--wp-space-200) * -1);
    border: 0;
    border-radius: var(--wp-radius-sm);
    background: transparent;
    color: var(--wp-accent);
    font: inherit;
    cursor: pointer;
    min-block-size: var(--wp-size-target-min);
  }

  .edit:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
  }

  .hint,
  .state {
    margin: 0;
  }

  .state {
    display: grid;
    justify-items: start;
    gap: var(--wp-space-200);
    padding-block: var(--wp-space-400);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    justify-items: center;
  }

  .cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: min(100%, var(--cell));
    aspect-ratio: 1;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: transparent;
    color: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  /* A fixed box for each emoji, at least 8 px inside its cell's circle;
     at 85 % of the box even the widest emoji fonts fit it. */
  .glyph {
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--glyph);
    block-size: var(--glyph);
    font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
    font-size: calc(var(--glyph) * 0.85);
    line-height: 1;
  }

  .cell[data-selected] {
    background: var(--chosen);
  }

  @media (hover: hover) {
    .cell:hover {
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
  }

  .cell:active {
    background: color-mix(in srgb, currentColor 16%, transparent);
  }

  .cell:focus-visible,
  .tab:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  /* The six slots are faintly filled; the one being changed is tinted. */
  .slot {
    background: color-mix(in srgb, currentColor 6%, transparent);
  }

  .slot[data-current] {
    background: var(--chosen);
  }

  .tones {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .tones .cell {
    inline-size: var(--cell);
  }

  .tone[aria-checked="true"] {
    background: var(--chosen);
  }

  .tabs {
    display: flex;
    justify-content: space-between;
    gap: var(--wp-space-050);
    padding: var(--wp-space-100) var(--wp-space-200);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
    background: var(--picker-bg);
  }

  .tab {
    display: inline-grid;
    place-items: center;
    flex: 1 1 0;
    max-inline-size: 2.75rem;
    min-inline-size: 0;
    block-size: 2.25rem;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: transparent;
    color: var(--wp-sys-text-secondary);
    cursor: pointer;
  }

  .tab[aria-current="true"] {
    background: var(--wp-sys-role-neutral-container);
    color: var(--wp-sys-text-primary);
  }

  .tab:disabled {
    color: var(--wp-sys-text-disabled);
    cursor: default;
  }

  @media (hover: hover) {
    .tab:not(:disabled):hover {
      color: var(--wp-sys-text-primary);
    }
  }
</style>
