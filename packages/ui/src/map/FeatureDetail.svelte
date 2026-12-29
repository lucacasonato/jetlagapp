<!--
  What a tapped station or place is (04 §5.7): its name, its kind with its
  symbol, how far it is (from the player, or from the centre of the hiding
  zone when the location is off) and, for a station, the lines that stop
  there and their modes when the map data has them.

  Phone looks show it in a compact sheet. On the web it is a card at the top
  start of the map. It closes with its ✕, with Escape and with a press
  outside it; a tap on another station or place shows that one instead (the
  screen passes its details). Over a map (`placement="overlay"`) it sits in
  the map's nearest positioned ancestor; `inline` leaves the card in the page.

  The screen works the details out (`featureDetails` in `@jetlag/map`) and
  owns whether it is open: `details` set is open, `onClose` asks to clear it.
-->
<script lang="ts">
  import type { FeatureDetails, LegendSymbol } from "@jetlag/map";
  import IconButton from "../actions/IconButton.svelte";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import { layerSymbol } from "./layer-symbols.ts";
  import MapSymbol from "./MapSymbol.svelte";

  interface Props {
    details: FeatureDetails | undefined;
    onClose: () => void;
    placement?: "overlay" | "inline";
  }

  const { details, onClose, placement = "overlay" }: Props = $props();

  const look = useLook();
  const uid = $props.id();
  const asSheet = $derived(placement === "overlay" && look.value !== "web");
  let card = $state<HTMLElement>();

  const KNOWN_MODES = new Set([
    "rail",
    "metro",
    "light_rail",
    "tram",
    "bus",
    "ferry",
    "monorail",
    "funicular",
  ]);

  const title = $derived<TextContent>(
    details === undefined
      ? { key: "maps.feature.station" }
      : details.name !== ""
      ? userText(details.name)
      : {
        key: details.kind === "station"
          ? "maps.feature.unnamedStation"
          : "maps.feature.unnamedPlace",
      },
  );
  const symbol = $derived<LegendSymbol | undefined>(
    details === undefined
      ? undefined
      : details.kind === "station"
      ? layerSymbol("stations")
      : layerSymbol(`pois:${details.category}`),
  );
  const kind = $derived<TextContent | undefined>(
    details === undefined ? undefined : details.kind === "station"
      ? { key: "maps.feature.station" }
      : { key: `maps.feature.category.${details.category}` },
  );
  const distance = $derived<TextContent | undefined>(
    details?.distance === undefined ? undefined : {
      key: details.distance.from === "you"
        ? "maps.feature.fromYou"
        : "maps.feature.fromZone",
      params: { distance: { metres: details.distance.metres } },
    },
  );
  const modeKey = (mode: string) =>
    `maps.feature.mode.${KNOWN_MODES.has(mode) ? mode : "other"}`;

  // The card closes like a popover: Escape, or a press anywhere else. A press
  // on another feature closes it, and the tap that follows opens that one.
  $effect(() => {
    if (asSheet || placement !== "overlay" || details === undefined) return;
    const press = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && card?.contains(target)) return;
      onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key);
    };
  });
</script>

{#snippet body()}
  {#if details !== undefined}
    <div class="body" data-kind={details.kind}>
      <div class="kind">
        {#if symbol !== undefined}
          <span class="symbol"><MapSymbol {symbol} /></span>
        {/if}
        {#if kind !== undefined}
          <Text msg={kind} role="callout" tone="secondary" />
        {/if}
      </div>
      {#if distance !== undefined}
        <Text msg={distance} role="callout" />
      {/if}
      {#if details.kind === "station" && details.lines.length > 0}
        <section class="lines" aria-labelledby="{uid}-lines">
          <Text
            id="{uid}-lines"
            msg={{ key: "maps.feature.lines" }}
            role="caption"
            tone="secondary"
            as="h3"
          />
          <ul class="modes">
            {#each details.modes as mode (mode)}
              <li class="chip"><Text msg={{ key: modeKey(mode) }} role="caption" tone="inherit" /></li>
            {/each}
          </ul>
          <ul class="names">
            {#each details.lines as line (line.id)}
              <li class="line">
                <MapSymbol symbol={{ kind: "line", mode: line.mode, color: line.color }} />
                <Text msg={userText(line.name)} role="callout" tone="inherit" />
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
{/snippet}

{#if asSheet}
  <Sheet
    open={details !== undefined}
    {title}
    size="fit"
    onDismiss={onClose}
  >
    <div data-testid="feature-detail">{@render body()}</div>
  </Sheet>
{:else if details !== undefined}
  <section
    bind:this={card}
    class="card"
    data-testid="feature-detail"
    data-look={look.value}
    data-placement={placement}
    aria-labelledby="{uid}-title"
  >
    <div class="head">
      <Text id="{uid}-title" msg={title} role="bodyStrong" as="h2" />
      <IconButton icon="ui.close" label={{ key: "common.action.close" }} onPress={onClose} />
    </div>
    {@render body()}
  </section>
{/if}

<style>
  .card {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    inline-size: min(100%, 20rem);
    max-block-size: calc(100% - 2 * var(--wp-space-300));
    overflow-y: auto;
    padding-block: var(--wp-space-200) var(--wp-space-300);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
  }

  .card[data-placement="overlay"] {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
    z-index: 3;
    inline-size: min(calc(100% - 2 * var(--wp-space-300) - var(--wp-size-target-min) - var(--wp-space-300)), 20rem);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .head :global(h2) {
    margin: 0;
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .kind {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .symbol {
    display: inline-flex;
    flex: none;
  }

  .symbol :global(.symbol) {
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .lines :global(h3) {
    margin: 0;
  }

  .modes,
  .names {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100) var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .chip {
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .line {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .line :global(.symbol) {
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-sm, 1rem);
  }
</style>
