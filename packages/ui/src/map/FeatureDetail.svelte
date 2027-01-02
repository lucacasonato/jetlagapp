<!--
  What a tapped station or place is (04 §5.7): its name, its kind with its
  symbol, how far it is (from the player, or from the centre of the hiding
  zone when the location is off) and, for a station, the lines that stop
  there by mode, each with a swatch drawn as the map draws the line.

  Over a map (`placement="overlay"`) it is a persistent sheet: a compact
  bottom sheet on a phone, and on a wide window the side panel at the end
  edge, which takes its room from the map (`Sheet`). It is not modal, so the
  map stays usable: a tap on another station or place shows that one (the
  screen passes its details). It closes with its ✕, with Escape and with a
  press outside it. `inline` draws the same content as a card in the page.

  A screen may add its own actions under the lines (`actions`).

  The screen works the details out (`featureDetails` in `@jetlag/map`) and
  owns whether it is open: `details` set is open, `onClose` asks to clear it.
-->
<script lang="ts">
  import type { FeatureDetails, LegendSymbol } from "@jetlag/map";
  import type { Snippet } from "svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import { layerSymbol } from "./layer-symbols.ts";
  import LineSwatch from "./LineSwatch.svelte";
  import MapSymbol from "./MapSymbol.svelte";

  interface Props {
    details: FeatureDetails | undefined;
    onClose: () => void;
    placement?: "overlay" | "inline";
    /**
     * What the screen offers for this feature, under its lines (the seekers'
     * station marks). It is given the details it is for.
     */
    actions?: Snippet<[FeatureDetails]> | undefined;
    /** A Time Trap on this station: what it is worth now and how it grows. */
    trap?: { value: Temporal.Duration; step: Temporal.Duration; interval: Temporal.Duration } | undefined;
  }

  const { details, onClose, placement = "overlay", actions, trap }: Props = $props();

  const look = useLook();
  const uid = $props.id();
  let body = $state<HTMLElement>();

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
  // The lines, by mode, in the order the details give the modes.
  const byMode = $derived(
    details?.kind !== "station" ? [] : details.modes.map((mode) => ({
      mode,
      lines: details.lines.filter((l) => l.mode === mode),
    })),
  );
  const modeKey = (mode: string) =>
    `maps.feature.mode.${KNOWN_MODES.has(mode) ? mode : "other"}`;

  // A tap outside closes it, as Escape does, once the tap is over: a tap on
  // another station or place shows that one instead (the screen has passed
  // its details by then), and the map does not move under the finger, as it
  // would if the side panel gave its room back at the press. A drag of the
  // map is not a tap and keeps it open.
  const TAP_SLOP = 6;
  const shown = $derived(details === undefined ? "" : `${details.kind}:${details.id}`);
  $effect(() => {
    if (placement !== "overlay" || details === undefined) return;
    let down: { x: number; y: number; was: string } | undefined;
    const press = (event: PointerEvent) => {
      const target = event.target;
      const panel = body?.closest("[data-overlay-panel]") ?? body;
      down = target instanceof Node && panel?.contains(target)
        ? undefined
        : { x: event.clientX, y: event.clientY, was: shown };
    };
    const release = (event: PointerEvent) => {
      const start = down;
      down = undefined;
      if (start === undefined) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      if (moved > TAP_SLOP) return;
      // After the click that may pick another feature.
      setTimeout(() => {
        if (shown === start.was) onClose();
      }, 0);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("keydown", key);
    };
  });
</script>

{#snippet content()}
  {#if details !== undefined}
    <div class="body" data-kind={details.kind}>
      <div class="row">
        {#if symbol !== undefined}
          <span class="lead"><MapSymbol {symbol} /></span>
        {/if}
        {#if kind !== undefined}
          <Text msg={kind} role="callout" tone="secondary" />
        {/if}
      </div>
      {#if distance !== undefined}
        <Text msg={distance} role="callout" />
      {/if}
      {#if trap !== undefined && details.kind === "station"}
        <div class="trap" data-testid="feature-trap">
          <span class="trap-icon"><Icon name="card.timeBonus" size="md" /></span>
          <div class="trap-text">
            <Text msg={{ key: "maps.feature.trap", params: { value: trap.value } }} role="bodyStrong" />
            <Text msg={{ key: "game.trap.grows", params: { step: trap.step, interval: trap.interval } }} role="footnote" tone="secondary" />
          </div>
        </div>
      {/if}
      {#if byMode.length > 0}
        <section class="lines" aria-labelledby="{uid}-lines">
          <Text
            id="{uid}-lines"
            msg={{ key: "maps.feature.lines" }}
            role="caption"
            tone="secondary"
            as="h3"
          />
          {#each byMode as group (group.mode)}
            <div class="mode" data-mode={group.mode}>
              <Text msg={{ key: modeKey(group.mode) }} role="label" tone="secondary" as="h4" />
              <ul class="names">
                {#each group.lines as line (line.id)}
                  <li class="row">
                    <span class="lead"><LineSwatch mode={line.mode} color={line.color} /></span>
                    <Text msg={userText(line.name)} role="callout" tone="inherit" />
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </section>
      {/if}
      {#if actions !== undefined}
        {@render actions(details)}
      {/if}
    </div>
  {/if}
{/snippet}

{#if placement === "overlay"}
  <Sheet
    open={details !== undefined}
    {title}
    size="fit"
    detents={["fit"]}
    persistent
    dismissible
    onDismiss={onClose}
  >
    <div bind:this={body} data-testid="feature-detail" data-look={look.value}>
      {@render content()}
    </div>
  </Sheet>
{:else if details !== undefined}
  <section
    class="card"
    data-testid="feature-detail"
    data-look={look.value}
    aria-labelledby="{uid}-title"
  >
    <div class="head">
      <Text id="{uid}-title" msg={title} role="bodyStrong" as="h2" />
      <IconButton icon="ui.close" label={{ key: "common.action.close" }} onPress={onClose} />
    </div>
    {@render content()}
  </section>
{/if}

<style>
  .card {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    inline-size: min(100%, 20rem);
    padding-block: var(--wp-space-200) var(--wp-space-300);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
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

  /* One left edge for everything: every row starts with a lead column of
     the same width (the symbol, a line's swatch), then its text. */
  .body {
    --lead: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-icon-md);
  }

  /* The trap has its own colour on the map (the station's mark), so the line
     that names it wears the same one. */
  .trap {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    border-inline-start: var(--wp-space-100) solid var(--wp-map-station-time-trap);
    background: color-mix(in srgb, var(--wp-map-station-time-trap) 14%, var(--wp-sys-surface-raised));
  }

  .trap-icon {
    display: inline-flex;
    flex: none;
    color: var(--wp-map-station-time-trap);
  }

  .trap-text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .lead {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: var(--lead);
  }

  .lead :global(.symbol) {
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
  }

  .lines,
  .mode {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .lines {
    gap: var(--wp-space-200);
    padding-block-start: var(--wp-space-100);
  }

  .lines :global(h3),
  .mode :global(h4) {
    margin: 0;
  }

  .names {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
