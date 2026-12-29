<!--
  What the symbols on the map mean (04 §5.7). It lists only what is on the map
  now: the station marks in use, the kinds of player and how old their
  locations are, zones, transit modes, places and areas. Every entry is a
  symbol and words, so the legend never relies on colour alone. A transit
  line's colour is the operator's own and says so.

  The heading is a button that opens and closes the list (`expanded`). With
  `toggle` off there is no heading button and the screen opens the legend from
  its own control (`MapControls`), and binds `expanded` so that control shows
  what is open. The card then closes with its ✕, with Escape and with a press
  on the map outside it other than on `anchor` (that control).

  Over a map (`placement="overlay"`) a phone look opens it as a sheet, which
  has the room for the whole list, and the web look opens a card at the
  bottom start. `inline` leaves the card in the page on every look.
-->
<script lang="ts">
  import type { LegendSection } from "@jetlag/map";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { useLook } from "../context/look.ts";
  import IconButton from "../actions/IconButton.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import MapSymbol from "./MapSymbol.svelte";

  interface Props {
    sections: readonly LegendSection[];
    expanded?: boolean;
    /** The heading opens and closes the list. */
    toggle?: boolean;
    placement?: "overlay" | "inline";
    /** The control that opens it: a press on it is not a press outside. */
    anchor?: HTMLElement | undefined;
  }

  let {
    sections,
    expanded = $bindable(false),
    toggle = true,
    placement = "inline",
    anchor,
  }: Props = $props();

  const look = useLook();
  const messages = getMessagesContext();
  const uid = $props.id();
  const panelId = `${uid}-panel`;
  const titleId = `${uid}-title`;
  const asSheet = $derived(placement === "overlay" && look.value !== "web");
  let card = $state<HTMLElement>();

  // The card over a map opened by its control closes like a popover: Escape,
  // or a press anywhere else.
  $effect(() => {
    if (asSheet || toggle || placement !== "overlay" || !expanded) return;
    const press = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (card?.contains(target) || anchor?.contains(target)) return;
      // Only a press on the map it is over: the rest of the screen (a status
      // panel, a question's controls) may change what the legend explains.
      const map = card?.closest("[data-map-state]") ?? card?.parentElement;
      if (map !== null && map !== undefined && !map.contains(target)) return;
      expanded = false;
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      expanded = false;
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key);
    };
  });

  const hasOperatorColours = $derived(
    sections.some((s) => s.entries.some((e) => e.symbol.kind === "line" && e.symbol.color !== "")),
  );
</script>

{#snippet list()}
  <!-- A list that scrolls has to be reachable with the keyboard. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="scroll" role="region" aria-label={messages.resolve({ key: "maps.legend.title" })} tabindex="0" data-sheet={asSheet || undefined}>
    {#if sections.length === 0}
      <Text msg={{ key: "maps.legend.empty" }} role="callout" tone="secondary" />
    {/if}
    {#each sections as section (section.id)}
      <section class="section" aria-labelledby="{uid}-{section.id}">
        <Text
          id="{uid}-{section.id}"
          msg={{ key: `maps.legend.section.${section.id}` }}
          role="caption"
          tone="secondary"
          as="h3"
        />
        <ul class="entries">
          {#each section.entries as entry (entry.id)}
            <li class="entry">
              <MapSymbol symbol={entry.symbol} />
              <Text msg={{ key: entry.key }} role="callout" tone="inherit" />
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    {#if hasOperatorColours}
      <Text msg={{ key: "maps.legend.lineColour" }} role="caption" tone="secondary" />
    {/if}
  </div>
{/snippet}

{#if asSheet}
  {#if toggle}
    <button
      type="button"
      class="opener"
      data-look={look.value}
      data-placement={placement}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      onclick={() => (expanded = true)}
    >
      <Icon name="map.legend" size="md" />
      <Text msg={{ key: "maps.legend.title" }} role="bodyStrong" tone="inherit" />
    </button>
  {/if}
  <Sheet bind:open={expanded} title={{ key: "maps.legend.title" }} size="medium">
    {@render list()}
  </Sheet>
{:else if toggle || expanded}
  <section
    bind:this={card}
    class="legend"
    data-look={look.value}
    data-placement={placement}
    data-expanded={expanded || undefined}
    aria-labelledby={titleId}
  >
    <h2 class="head">
      {#if toggle}
        <button
          type="button"
          class="trigger"
          aria-expanded={expanded}
          aria-controls={panelId}
          onclick={() => (expanded = !expanded)}
        >
          <Icon name="map.legend" size="md" />
          <span id={titleId} class="title"><Text msg={{ key: "maps.legend.title" }} role="bodyStrong" tone="inherit" /></span>
          <span class="chevron"><Icon name="ui.chevronDown" size="md" /></span>
        </button>
      {:else}
        <span class="static">
          <Icon name="map.legend" size="md" />
          <span id={titleId} class="title"><Text msg={{ key: "maps.legend.title" }} role="bodyStrong" tone="inherit" /></span>
        </span>
        <IconButton icon="ui.close" label={{ key: "common.action.close" }} onPress={() => (expanded = false)} />
      {/if}
    </h2>
    <div id={panelId} class="body" hidden={!expanded}>
      {@render list()}
    </div>
  </section>
{/if}

<style>
  .legend {
    box-sizing: border-box;
    inline-size: min(100%, 20rem);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
    overflow: hidden;
  }

  /* Above the credits, which sit in the corner. */
  .legend[data-placement="overlay"] {
    position: absolute;
    inset-block-end: calc(var(--map-overlay-bottom, 0) * 1px + var(--wp-size-target-min) + var(--wp-space-200));
    inset-inline-start: var(--wp-space-300);
    z-index: 2;
    inline-size: min(calc(100% - 2 * var(--wp-space-300)), 18rem);
  }

  .opener {
    position: absolute;
    inset-block-end: calc(var(--map-overlay-bottom, 0) * 1px + var(--wp-size-target-min) + var(--wp-space-200));
    inset-inline-start: var(--wp-space-300);
    z-index: 2;
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-400);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    font: inherit;
    cursor: pointer;
  }

  .opener:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .legend[data-look="web"] {
    border-radius: var(--wp-radius-md);
  }

  .legend:not([data-expanded]) {
    inline-size: auto;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0;
    font: inherit;
  }

  .trigger,
  .static {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-300);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  .trigger {
    cursor: pointer;
  }

  .title {
    flex: 1;
  }

  .trigger:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
    box-shadow: inset 0 0 0 calc(var(--wp-focus-width) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  @media (hover: hover) {
    .trigger:hover {
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
  }

  .chevron {
    display: inline-flex;
    flex: none;
    transition: rotate var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .legend[data-expanded] .chevron {
    rotate: 180deg;
  }

  .scroll {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    max-block-size: min(60vh, 24rem);
    overflow-y: auto;
    padding-block: var(--wp-space-100) var(--wp-space-300);
    padding-inline: var(--wp-space-300);
    border-block-start: 1px solid color-mix(in srgb, var(--wp-sys-border-default) 30%, transparent);
  }

  /* The last few pixels fade out, so a list that scrolls on does not look
     cut off. */
  .scroll:not([data-sheet]) {
    /* Only the alpha of a mask counts, so any opaque colour will do. */
    mask-image: linear-gradient(to bottom, currentColor calc(100% - var(--wp-space-400)), transparent);
  }

  /* In a sheet the sheet scrolls, and there is no frame to draw. */
  .scroll[data-sheet] {
    max-block-size: none;
    overflow: visible;
    border-block-start: 0;
    padding-inline: 0;
  }

  .scroll:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    padding-block-start: var(--wp-space-200);
  }

  .entries {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-icon-lg);
  }
</style>
