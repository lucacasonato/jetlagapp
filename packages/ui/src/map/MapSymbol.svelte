<!--
  A map symbol drawn in the page (04 §5.7): the same shapes and colours the
  map draws on its canvas, for the legend, the layer list and any text that
  names a marker. The drawing is decorative; the text next to it carries the
  meaning. The shapes come from `@jetlag/map` (`shapes.ts`), so a marker in a
  list and on the map are one drawing, and the colours are the map tokens.
-->
<script lang="ts">
  import {
    cone,
    disc,
    GLYPH_BOX,
    hexagon,
    type LegendSymbol,
    modeStyle,
    PIN_PATH,
    POI_GLYPHS,
    squircle,
    star,
  } from "@jetlag/map";

  interface Props {
    symbol: LegendSymbol;
    /** Draw a heading cone behind a player marker. */
    heading?: boolean;
  }

  const { symbol, heading = false }: Props = $props();

  const uid = $props.id();

  const mode = $derived(symbol.kind === "line" ? modeStyle(symbol.mode) : undefined);
  const player = $derived(
    symbol.kind === "player"
      ? {
        ring: symbol.role === "hider" ? squircle(13, 6) : disc(13),
        shape: symbol.role === "hider" ? squircle(10.5, 4.5) : disc(11),
        outer: symbol.role === "hider" ? squircle(14.5, 7) : disc(14.5),
      }
      : undefined,
  );
  const big = hexagon(13);
  const levelDash: Record<number, string | undefined> = {
    1: undefined,
    2: "5 3",
    3: "2.5 2.5",
    4: "1 2.5",
  };
  const levelWidth: Record<number, number> = { 1: 2.5, 2: 2, 3: 1.5, 4: 1.25 };
</script>

<svg class="symbol" viewBox="0 0 32 32" aria-hidden="true" focusable="false" data-kind={symbol.kind}>
  {#if symbol.kind === "station"}
    {#if symbol.state === "eliminated"}
      <path d={hexagon(11)} class="hollow" />
    {:else if symbol.state === "selected"}
      <path d={hexagon(15)} class="ring-fill" />
      <path d={hexagon(8.5)} class="station-fill" />
    {:else if symbol.state === "timeTrap"}
      <path d={big} class="timetrap" />
      <circle cx="16" cy="17" r="4.4" class="watch" />
      <path d="M14.4 10.6h3.2M16 17l2.4-2.4" class="watch" />
    {:else if symbol.state === "revealed"}
      <path d={big} class="station" />
      <path d={big} class="revealed-dash" />
    {:else}
      <path d={big} class="station" />
      {#if symbol.state === "candidate"}
        <path d={hexagon(6.5)} class="candidate" />
      {/if}
    {/if}
  {:else if symbol.kind === "player"}
    {#if heading}
      <path d={cone(15.5, 30)} class={["cone", symbol.role]} />
    {/if}
    {#if symbol.tier === "lost"}
      <path d={player?.shape} class="lost" />
    {:else}
      {#if symbol.self && symbol.tier !== "stale"}
        <path d={player?.outer} class={["self-ring", symbol.role]} />
      {/if}
      <path d={player?.shape} class={["player", symbol.role, symbol.tier]} />
      {#if symbol.tier === "stale"}
        <path d={player?.ring} class={["stale-ring", symbol.role]} />
      {/if}
    {/if}
  {:else if symbol.kind === "poi"}
    <path d={PIN_PATH} class="pin" />
    <g transform="translate(9.5 7) scale({13 / GLYPH_BOX})">
      <path d={POI_GLYPHS[symbol.category] ?? ""} class="glyph" fill-rule="evenodd" />
    </g>
  {:else if symbol.kind === "zone"}
    <circle cx="16" cy="16" r="12.5" class={["zone", symbol.variant]} />
  {:else if symbol.kind === "border"}
    <rect x="2" y="2" width="28" height="28" class="dim" />
    <rect x="6" y="6" width="20" height="20" class="border" />
  {:else if symbol.kind === "exclusion"}
    <defs>
      <pattern id="{uid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" class="hatch-bg" />
        <path d="M0 0v6" class="hatch-line" />
      </pattern>
    </defs>
    <rect x="3" y="7" width="26" height="18" rx="2" fill="url(#{uid}-hatch)" class="exclusion" />
  {:else if symbol.kind === "division"}
    <path
      d="M2 16h28"
      class="division"
      stroke-width={levelWidth[symbol.level]}
      stroke-dasharray={levelDash[symbol.level]}
    />
  {:else if symbol.kind === "diagram"}
    <defs>
      <pattern id="{uid}-no" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" class="diagram no" />
        <path d="M0 0v6" class="pattern-line no" />
      </pattern>
      <pattern id="{uid}-hotter" width="10" height="10" patternUnits="userSpaceOnUse">
        <rect width="10" height="10" class="diagram hotter" />
        <path d="M2 6.5L5 3.5L8 6.5" class="pattern-line hotter" />
      </pattern>
      <pattern id="{uid}-colder" width="10" height="10" patternUnits="userSpaceOnUse">
        <rect width="10" height="10" class="diagram colder" />
        <path d="M2 3.5L5 6.5L8 3.5" class="pattern-line colder" />
      </pattern>
    </defs>
    {#if symbol.outcome === "no" || symbol.outcome === "hotter" || symbol.outcome === "colder"}
      <rect x="3" y="7" width="26" height="18" rx="2" fill="url(#{uid}-{symbol.outcome})" class="diagram-edge" />
    {:else}
      <rect x="3" y="7" width="26" height="18" rx="2" class={["diagram", symbol.outcome, "diagram-edge"]} />
    {/if}
  {:else if symbol.kind === "askPoint"}
    <path d={star(12.5, 5.4)} class={["ask", symbol.end && "end"]} />
  {:else if symbol.kind === "feature"}
    <circle cx="16" cy="16" r="5" class="feature" />
  {:else if symbol.kind === "radius"}
    <path d="M2 16h28" class="radius" />
  {:else if symbol.kind === "eliminated"}
    <defs>
      <pattern id="{uid}-cut" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" class="cut-bg" />
        <path d="M0 0v6" class="cut-line" />
      </pattern>
    </defs>
    <rect x="3" y="7" width="26" height="18" rx="2" fill="url(#{uid}-cut)" />
  {:else if symbol.kind === "candidate"}
    <rect x="4" y="8" width="24" height="16" rx="3" class="candidate-edge" />
  {:else if symbol.kind === "line" && mode !== undefined}
    <path d="M2 16h28" class="casing" stroke-width={mode.width + 2.5} />
    <path
      d="M2 16h28"
      class="line"
      style:--line-colour={symbol.color === "" ? undefined : symbol.color}
      stroke-width={mode.width}
      stroke-dasharray={mode.dash?.map((d) => d * mode.width).join(" ")}
      stroke-linecap={mode.dash === undefined ? "round" : "butt"}
    />
  {/if}
</svg>

<style>
  .symbol {
    display: block;
    flex: none;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
    overflow: visible;
  }

  .station {
    fill: var(--wp-map-station-default-fill);
    stroke: var(--wp-map-station-default-ring);
    stroke-width: 2.25;
    stroke-linejoin: round;
  }

  .station-fill {
    fill: var(--wp-map-station-default-fill);
  }

  .ring-fill {
    fill: var(--wp-map-station-default-ring);
  }

  .candidate {
    fill: none;
    stroke: var(--wp-map-candidate-edge);
    stroke-width: 1.75;
  }

  .hollow {
    fill: none;
    stroke: var(--wp-map-station-eliminated);
    stroke-width: 1.75;
    stroke-linejoin: round;
  }

  .timetrap {
    fill: var(--wp-map-station-time-trap);
    stroke: var(--wp-map-station-default-ring);
    stroke-width: 2.25;
    stroke-linejoin: round;
  }

  .watch {
    fill: none;
    stroke: var(--wp-map-station-default-ring);
    stroke-width: 1.75;
    stroke-linecap: round;
  }

  .revealed-dash {
    fill: none;
    stroke: var(--wp-map-zone-revealed);
    stroke-width: 2.5;
    stroke-dasharray: 3.2 2.4;
    stroke-linejoin: round;
  }

  .player {
    stroke-width: 2.5;
  }

  .player.seeker {
    fill: var(--wp-map-player-seeker-disc);
    stroke: var(--wp-map-player-seeker-ring);
  }

  .player.hider {
    fill: var(--wp-map-player-hider-disc);
    stroke: var(--wp-map-player-hider-ring);
  }

  .player.aging {
    opacity: 0.85;
  }

  /* Old fix: a faint fill and a dashed ring in the role colour. */
  .player.stale {
    stroke-width: 0;
  }

  .player.stale.seeker {
    fill: color-mix(in srgb, var(--wp-map-player-seeker-disc) 40%, transparent);
  }

  .player.stale.hider {
    fill: color-mix(in srgb, var(--wp-map-player-hider-disc) 40%, transparent);
  }

  .stale-ring {
    fill: none;
    stroke-width: 2.25;
    stroke-dasharray: 3.6 3;
  }

  .stale-ring.seeker {
    stroke: var(--wp-map-player-seeker-disc);
  }

  .stale-ring.hider {
    stroke: var(--wp-map-player-hider-disc);
  }

  .self-ring {
    fill: none;
    stroke-width: 2;
  }

  .self-ring.seeker {
    stroke: var(--wp-map-player-seeker-disc);
  }

  .self-ring.hider {
    stroke: var(--wp-map-player-hider-disc);
  }

  .cone.seeker {
    fill: var(--wp-map-player-seeker-disc);
    opacity: 0.3;
  }

  .cone.hider {
    fill: var(--wp-map-player-hider-disc);
    opacity: 0.3;
  }

  .lost {
    fill: none;
    stroke: color-mix(in srgb, var(--wp-map-base-label-text) 65%, var(--wp-map-base-land));
    stroke-width: 2.5;
  }

  .pin {
    fill: var(--wp-map-poi-pin);
    stroke: var(--wp-map-poi-glyph);
    stroke-width: 1.75;
    stroke-linejoin: round;
  }

  .glyph {
    fill: var(--wp-map-poi-glyph);
  }

  .zone {
    stroke-width: 2.5;
  }

  .zone.own,
  .zone.preview {
    fill: var(--wp-map-zone-hider-fill);
    stroke: var(--wp-map-zone-hider-stroke);
    stroke-dasharray: 5 3.5;
  }

  .zone.preview {
    opacity: 0.7;
  }

  .zone.revealed {
    fill: none;
    stroke: var(--wp-map-zone-revealed);
    stroke-dasharray: 3 3;
  }

  .dim {
    fill: var(--wp-map-border-mask);
  }

  .border {
    fill: var(--wp-map-base-land);
    stroke: var(--wp-map-border-game);
    stroke-width: 3;
  }

  .hatch-bg {
    fill: color-mix(in srgb, var(--wp-map-exclusion) 10%, transparent);
  }

  .hatch-line {
    stroke: color-mix(in srgb, var(--wp-map-exclusion) 55%, transparent);
    stroke-width: 1.5;
  }

  .exclusion {
    stroke: var(--wp-map-exclusion);
    stroke-width: 2;
  }

  .division {
    fill: none;
    stroke: color-mix(in srgb, var(--wp-map-base-label-text) 75%, var(--wp-map-base-land));
  }

  .diagram.yes {
    fill: var(--wp-map-diagram-yes);
  }

  .diagram.no {
    fill: var(--wp-map-eliminated-fill);
  }

  .diagram.hotter {
    fill: var(--wp-map-diagram-hotter);
  }

  .diagram.colder {
    fill: var(--wp-map-diagram-colder);
  }

  .diagram.tentacleHit {
    fill: var(--wp-map-diagram-tentacle-hit);
  }

  .diagram.tentacleOther {
    fill: var(--wp-map-diagram-tentacle-other);
  }

  .diagram-edge {
    stroke: var(--wp-map-diagram-radius);
    stroke-width: 1.25;
    stroke-opacity: 0.6;
  }

  .pattern-line {
    fill: none;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .pattern-line.no {
    stroke: var(--wp-map-eliminated-hatch);
    stroke-width: 1;
  }

  .pattern-line.hotter {
    stroke: color-mix(in srgb, var(--wp-map-diagram-hotter) 85%, transparent);
  }

  .pattern-line.colder {
    stroke: color-mix(in srgb, var(--wp-map-diagram-colder) 85%, transparent);
  }

  .ask {
    fill: var(--wp-map-diagram-ask-point);
    stroke: var(--wp-map-diagram-ask-point);
    stroke-width: 1.5;
    stroke-linejoin: round;
  }

  .ask.end {
    fill: var(--wp-map-base-label-halo);
    stroke-width: 2;
  }

  .feature {
    fill: var(--wp-map-diagram-feature);
    stroke: var(--wp-map-base-label-halo);
    stroke-width: 1.5;
  }

  .radius {
    fill: none;
    stroke: var(--wp-map-diagram-radius);
    stroke-width: 2;
    stroke-dasharray: 6 4;
  }

  .cut-bg {
    fill: var(--wp-map-eliminated-fill);
  }

  .cut-line {
    stroke: var(--wp-map-eliminated-hatch);
    stroke-width: 1;
  }

  .candidate-edge {
    fill: none;
    stroke: var(--wp-map-candidate-edge);
    stroke-width: 1.5;
  }

  .casing {
    fill: none;
    stroke: var(--wp-sys-surface-raised);
    opacity: 0.9;
    stroke-linecap: round;
  }

  .line {
    fill: none;
    stroke: var(--line-colour, var(--wp-map-border-game));
  }
</style>
