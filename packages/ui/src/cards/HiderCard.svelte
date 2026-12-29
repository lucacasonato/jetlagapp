<!--
  A hider card (04 §5.9.5), laid out like the printed one: a white face in the
  5:7 shape of a playing card, a heavy all-caps title in navy and light body
  text. A powerup and a time bonus have a large line icon in a hexagon above
  the title; a time bonus ends in three S/M/L tiles (the size of this game
  filled); a curse and a plain card are text, the title at the top and, for a
  curse, the casting cost at the foot. `state="deck"` (or no `card`) shows the
  back, which carries no content.

  The card text and the values in it come from the content catalogs, bound to
  the size and units of the game before they get here. The component only lays
  them out. Where the kind needs a number (the time bonus), it takes it from
  `card.bonus` as a duration.

  A card is one element for assistive technology: one summary, with the
  actions beside it. A card that cannot be played says why, in text.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { buttonVariant } from "../internal/actions.ts";
  import { SIZE_LETTER_KEYS, SIZE_NAMES, type SizeName, sizeName } from "../game/game.ts";
  import type { TextContent } from "../msg.ts";
  import type { CardAction, CardDensity, CardState, CardView } from "./cards.ts";
  import { extraOf, iconOf, summaryOf } from "./card-text.ts";

  interface Props {
    /** Absent for a face-down card: there is nothing to show. */
    card?: CardView | undefined;
    size?: SizeName | undefined;
    state?: CardState;
    density?: CardDensity;
    /** Shows the S/M/L tiles of a time bonus in every density. */
    showAllSizes?: boolean;
    /** Why a card in `notPlayable` cannot be played. */
    reason?: TextContent | undefined;
    /** The card a Duplicate stands for. */
    copyOf?: TextContent | undefined;
    actions?: readonly CardAction[];
    /** Makes the card a button. With `state="selected"` it is a toggle. */
    onPress?: (() => void) | undefined;
    /** The card is one of a set to choose from, so it is a toggle. */
    selectable?: boolean;
  }

  const {
    card,
    size,
    state = "inHand",
    density = "full",
    showAllSizes = false,
    reason,
    copyOf,
    actions = [],
    onPress,
    selectable = false,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const current = $derived<SizeName>(size ?? (game === undefined ? "medium" : sizeName(game.size)));
  const faceDown = $derived(card === undefined || state === "deck");
  const bonus = $derived(card?.bonus?.[current]);
  // Powerups and bonuses lead with an icon; curses and plain cards are text.
  const drawn = $derived(card !== undefined && (card.kind === "powerup" || card.kind === "time_bonus" || card.kind === "time_bonus_pct"));
  const tiles = $derived(
    card?.bonus !== undefined && (density === "full" || density === "hand" || showAllSizes),
  );
  const summary = $derived(
    summaryOf(messages, card, state, { reason, copyOf }),
  );
  const extra = $derived(extraOf(messages, card, state, { reason, copyOf }));
  const toggled = $derived(selectable ? state === "selected" : undefined);
  const shownActions = $derived(density === "thumb" || faceDown ? [] : actions);
  const frame = $derived(
    state === "selected" ? "selected" : state === "notPlayable" ? "locked" : "plain",
  );
  // A long word cannot be hyphenated and should not be broken, so a title
  // with one is set smaller instead, down to a floor.
  const titleScale = $derived.by(() => {
    if (card === undefined || density === "thumb") return 1;
    const longest = Math.max(
      0,
      ...messages.resolve(card.name).split(/\s+/).map((word) => [...word].length),
    );
    const budget = density === "full" ? 13 : 9;
    return Math.min(1, Math.max(0.6, budget / Math.max(longest, 1)));
  });
  const lines = $derived(density === "full" ? undefined : density === "listRow" ? 3 : 5);
</script>

{#snippet face(hidden: boolean)}
  <span
    class="face"
    data-kind={faceDown ? "back" : card?.kind}
    data-layout={drawn ? "art" : "text"}
    data-density={density}
    data-state={state}
    aria-hidden={hidden ? "true" : undefined}
    style:--title-scale={titleScale}
  >
    {#if faceDown || card === undefined}
      <span class="hex"><Icon name="card.deck" size="xl" /></span>
    {:else}
      {#if card.expansion === true && density !== "thumb"}
        <span class="exp"><Text msg={{ key: "game.card.expansion" }} role="caption" tone="inherit" /></span>
      {/if}

      {#if drawn}
        <span class="art"><span class="hex"><Icon name={iconOf(card)} size="xl" /></span></span>
      {:else if density === "thumb"}
        <span class="art"><Icon name={iconOf(card)} size="lg" /></span>
      {/if}

      {#if density !== "thumb"}
        <span class="title"><Text msg={card.name} role="cardTitle" uppercase tone="inherit" balance /></span>
      {/if}

      {#if bonus !== undefined && !tiles}
        <span class="value">
          <Text msg={{ key: "game.card.bonus.value", params: { value: bonus } }} role={density === "full" ? "display" : "bodyStrong"} tone="inherit" numeric />
        </span>
      {:else if card.percent !== undefined}
        <span class="value" data-percent>
          <Text msg={{ key: "game.card.bonus.percent", params: { percent: card.percent } }} role={density === "full" ? "display" : "bodyStrong"} tone="inherit" numeric />
        </span>
      {/if}

      {#if density !== "thumb" && card.kind !== "time_bonus" && card.kind !== "time_bonus_pct"}
        <span class="body">
          <Text msg={card.text} role="cardBody" tone="inherit" maxLines={lines} />
        </span>
      {/if}

      {#if tiles && card.bonus !== undefined}
        <!-- Read out: the value of this game's size. The three tiles are for the eye. -->
        <VisuallyHidden><Text msg={{ key: "game.card.bonus.value", params: { value: card.bonus[current] } }} role="caption" numeric /></VisuallyHidden>
        <span class="tiles" aria-hidden="true">
          {#each SIZE_NAMES as name (name)}
            <!-- One tile per size, like the printed card: the size letter on a
                 band of its colour, the value under it. -->
            <span class="tile" data-size={name} data-current={name === current || undefined}>
              <span class="band"><Text msg={{ key: SIZE_LETTER_KEYS[name] }} role="label" tone="inherit" /></span>
              <span class="amount">
                <Text msg={{ key: "game.card.bonus.short", params: { value: card.bonus[name] } }} role="bodyStrong" tone="inherit" numeric />
              </span>
            </span>
          {/each}
        </span>
      {/if}

      {#if card.kind === "curse" && card.cost !== undefined && density === "full"}
        <span class="cost">
          <Text msg={{ key: "game.card.castingCost" }} role="label" tone="inherit" uppercase />
          <span class="cost-text"><Text msg={card.cost} role="cardBody" tone="inherit" /></span>
        </span>
      {/if}
    {/if}

    {#if state === "selected"}
      <span class="mark"><Icon name="ui.check" size="md" /></span>
    {:else if state === "notPlayable"}
      <span class="mark"><Icon name="ui.lock" size="sm" /></span>
    {/if}
  </span>
{/snippet}

<div class="card" data-state={state} data-density={density} data-frame={frame}>
  {#if onPress !== undefined}
    <!-- The name of the button is what it shows, so what is read is what is seen. The kind and the state follow as hidden text. -->
    <Pressable {onPress} pressed={toggled} radius="lg">
      {@render face(false)}
      <VisuallyHidden><Text msg={extra} role="caption" /></VisuallyHidden>
    </Pressable>
  {:else}
    <span role="group" aria-label={messages.resolve(summary)} class="static">
      {@render face(true)}
    </span>
  {/if}

  {#if (state === "notPlayable" && reason !== undefined && density !== "thumb") || state === "playing" || state === "played" || state === "discarded" || state === "duplicatedAs"}
    <span class="note" data-state={state}>
      {#if state === "notPlayable" && reason !== undefined}
        <Text msg={reason} role="caption" tone="secondary" />
      {:else if state === "playing"}
        <Text msg={{ key: "game.card.state.playing" }} role="caption" tone="secondary" />
      {:else if state === "played"}
        <Text msg={{ key: "game.card.state.played" }} role="caption" tone="secondary" />
      {:else if state === "discarded"}
        <Text msg={{ key: "game.card.state.discarded" }} role="caption" tone="secondary" />
      {:else if state === "duplicatedAs" && copyOf !== undefined}
        <Text msg={{ key: "game.card.state.copyOf", params: { name: messages.resolve(copyOf) } }} role="caption" tone="secondary" />
      {/if}
    </span>
  {/if}

  {#if shownActions.length > 0}
    <span class="actions">
      {#each shownActions as action (action.id)}
        <Button
          label={action.label}
          variant={buttonVariant(action.variant, "secondary")}
          size="md"
          disabled={action.disabled ?? false}
          disabledReason={action.disabledReason}
          onPress={action.onPress}
        />
      {/each}
    </span>
  {/if}
</div>

<style>
  .card {
    display: inline-flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: 100%;
  }

  .card[data-density="full"] {
    inline-size: min(100%, 20rem);
  }

  .card[data-density="hand"] {
    inline-size: 12rem;
  }

  .card[data-density="thumb"] {
    inline-size: 4.5rem;
  }

  .card[data-density="listRow"] {
    inline-size: 100%;
  }

  .static,
  .card :global(.pressable) {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    inline-size: 100%;
    text-align: start;
  }

  /* No hyphenation, and the title reflows before a word breaks. */
  .face :global(.text) {
    hyphens: manual;
  }

  /*
    The printed face: white, 5:7, in every theme. The sizes are in rem, so the
    card grows with the text size and a longer text grows the card rather than
    spilling out of it.
  */
  .face {
    --face-field: var(--wp-sys-card-face-field);
    --face-ink: var(--wp-sys-card-face-ink);
    --face-accent: var(--wp-sys-card-face-accent);
    /* A carousel that must fit a height sets --card-scale (CardCarousel). */
    --pad: calc(var(--wp-space-400) * var(--card-scale, 1));
    --hex: calc(9rem * var(--card-scale, 1));
    --title-size: calc(1.5rem * var(--card-scale, 1));
    --body-size: calc(1rem * var(--card-scale, 1));
    position: relative;
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
    aspect-ratio: 5 / 7;
    padding: calc(var(--pad) + var(--wp-space-100));
    /* A hairline and a soft shadow: a white card on a light page needs an
       edge, not a frame. */
    border: 1px solid var(--wp-sys-border-subtle);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--face-field);
    color: var(--face-ink);
    box-shadow: var(--wp-elevation-1-shadow);
    transition: transform var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .face[data-density="hand"] {
    --pad: var(--wp-space-200);
    --hex: 5.25rem;
    --title-size: 1.0625rem;
    --body-size: 0.8125rem;
    gap: var(--wp-space-200);
  }

  .face[data-density="thumb"] {
    --pad: var(--wp-space-050);
    --hex: 2.5rem;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-050);
    text-align: center;
  }

  .face[data-density="listRow"] {
    --pad: var(--wp-space-300);
    --hex: 2.75rem;
    --title-size: 1.125rem;
    --body-size: 0.9375rem;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-400);
    aspect-ratio: auto;
  }

  /* The back: the logo badge, navy with the hexagon emblem. */
  .face[data-kind="back"] {
    --hex: 8rem;
    --face-field: var(--wp-sys-surface-badge-field);
    --face-ink: var(--wp-sys-surface-badge-frame);
    --face-accent: var(--wp-sys-surface-badge-frame);
    align-items: center;
    justify-content: center;
    border: var(--wp-border-frame-card) solid var(--wp-sys-surface-badge-frame);
    /* A navy edge outside the off-white frame, so the frame shows on a light
       page too, and the drop shadow of a card on the table. */
    box-shadow: 0 0 0 1.5px var(--wp-sys-surface-badge-field), var(--wp-elevation-2-shadow);
    background-image: radial-gradient(
      circle at 50% 45%,
      color-mix(in srgb, var(--wp-sys-surface-badge-frame) 10%, transparent),
      transparent 60%
    );
  }

  /* A thin inner frame line, as on a printed card back. */
  .face[data-kind="back"]::after {
    content: "";
    position: absolute;
    inset: var(--wp-space-200);
    border: 1.5px solid color-mix(in srgb, var(--wp-sys-surface-badge-frame) 35%, transparent);
    border-radius: var(--wp-shape-badge-inner-radius);
    pointer-events: none;
  }

  .face[data-kind="back"][data-density="thumb"]::after,
  .face[data-kind="back"][data-density="listRow"]::after {
    inset: var(--wp-space-050);
  }

  .face[data-kind="back"][data-density="hand"] {
    --hex: 5rem;
  }

  .face[data-kind="back"][data-density="thumb"] {
    --hex: 2.5rem;
  }

  .face[data-kind="back"][data-density="listRow"] {
    --hex: 2rem;
    aspect-ratio: auto;
  }

  /* A regular hexagon drawn as an outline, with the line icon inside. */
  .hex {
    --hex-line: var(--face-accent);
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    inline-size: var(--hex);
    block-size: calc(var(--hex) * 0.866);
    background: var(--hex-line);
    clip-path: var(--wp-shape-hexagon-clip-path);
    color: var(--hex-line);
  }

  .hex::before {
    content: "";
    position: absolute;
    inset: 8%;
    background: var(--face-field);
    clip-path: var(--wp-shape-hexagon-clip-path);
  }

  .hex :global(.icon[data-size]) {
    --icon: calc(var(--hex) * 0.54);
    position: relative;
  }

  .face[data-kind="time_bonus"] .hex,
  .face[data-kind="time_bonus_pct"] .hex {
    --hex-line: var(--face-ink);
  }

  .face[data-kind="back"] .hex {
    --hex-line: var(--face-ink);
  }

  .art {
    display: flex;
    flex: none;
    justify-content: center;
  }

  .face[data-density="listRow"] .art {
    justify-content: flex-start;
  }

  .face[data-density="thumb"] .art {
    color: var(--face-accent);
  }

  /* A powerup or a time bonus: the icon, then the title and text in the middle. */
  .face[data-layout="art"] .title,
  .face[data-layout="art"] .body {
    text-align: center;
  }

  .face[data-layout="art"][data-density="listRow"] .title,
  .face[data-layout="art"][data-density="listRow"] .body {
    text-align: start;
  }

  .title {
    display: block;
    min-inline-size: 0;
  }

  /* The title sits right under the emblem, as printed; what is left of the
     card falls below the text, and the size tiles stand at the foot. */
  .face[data-layout="art"]:not([data-density="listRow"]) .art {
    margin-block-start: var(--wp-space-200);
  }

  .face[data-layout="art"] .tiles + .cost,
  .face[data-layout="art"] .body {
    margin-block-end: auto;
  }

  /* The heaviest weight the display face has. */
  .face[data-density] .title :global(.text) {
    display: block;
    font-size: calc(var(--title-size) * var(--title-scale, 1));
    line-height: 1.08;
    font-weight: 900;
    overflow-wrap: anywhere;
  }

  /* The text is an inline span: its own line height does not reach the line
     box. The block around it needs the size and the unitless line height, or
     the strut keeps the inherited one and the lines come out double spaced. */
  .body {
    display: block;
    min-inline-size: 0;
  }

  .face[data-density] .body {
    font-size: var(--body-size);
    line-height: 1.4;
  }

  .face[data-density] .title {
    font-size: calc(var(--title-size) * var(--title-scale, 1));
    line-height: 1.08;
  }

  .face[data-density] .cost-text {
    font-size: var(--body-size);
    line-height: 1.3;
  }

  .face[data-density] .body :global(.text) {
    font-size: var(--body-size);
    line-height: 1.4;
    font-weight: 300;
  }

  .value {
    display: block;
    text-align: center;
  }

  .value[data-percent] {
    margin-block: auto;
  }

  .tiles {
    display: flex;
    gap: var(--wp-space-200);
    margin-block-start: auto;
  }

  .tile {
    --tile-field: var(--wp-sys-card-size-small-field);
    --tile-ink: var(--wp-sys-card-size-small-ink);
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    align-items: stretch;
    min-inline-size: 0;
    overflow: hidden;
    border: var(--wp-border-frame-card) solid var(--tile-field);
    border-radius: var(--wp-radius-sm);
  }

  .band {
    display: block;
    padding-block: var(--wp-space-050);
    background: var(--tile-field);
    color: var(--tile-ink);
    text-align: center;
  }

  .tile[data-size="medium"] {
    --tile-field: var(--wp-sys-card-size-medium-field);
    --tile-ink: var(--wp-sys-card-size-medium-ink);
  }

  .tile[data-size="large"] {
    --tile-field: var(--wp-sys-card-size-large-field);
    --tile-ink: var(--wp-sys-card-size-large-ink);
  }

  /* The value of each size in a box of its colour. The size of this game is filled. */
  .amount {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 2.25rem;
    padding-inline: var(--wp-space-050);
    background: var(--face-field);
    color: var(--face-ink);
    text-align: center;
  }

  .tile[data-current] .amount {
    background: var(--tile-field);
    color: var(--tile-ink);
  }

  .tile :global(.text) {
    overflow-wrap: normal;
  }

  .face[data-density="full"] .amount {
    min-block-size: 3rem;
  }

  .amount :global(.text) {
    white-space: nowrap;
  }

  .face[data-density="full"] .amount :global(.text) {
    font-size: calc(1rem * var(--card-scale, 1));
  }

  .face[data-density="hand"] .amount :global(.text) {
    font-size: 0.8125rem;
  }

  .cost {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    margin-block-start: auto;
  }

  .face[data-density] .cost-text :global(.text) {
    font-size: var(--body-size);
    line-height: 1.3;
    font-weight: 800;
  }

  .exp {
    position: absolute;
    inset-block-start: var(--wp-space-100);
    inset-inline-end: var(--wp-space-100);
    padding-inline: var(--wp-space-100);
    border: var(--wp-border-frame-chip) solid currentColor;
    border-radius: var(--wp-radius-xs);
    background: var(--face-field);
    z-index: 1;
  }

  .mark {
    position: absolute;
    inset-block-end: var(--wp-space-100);
    inset-inline-end: var(--wp-space-100);
    display: inline-flex;
    padding: var(--wp-space-050);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent);
    color: var(--wp-on-accent);
  }

  .note {
    display: block;
  }

  .actions {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--wp-space-200);
  }

  /* States. Each one changes more than colour: a lift, a dash, a mark or a word. */
  .card[data-frame="selected"] .face {
    outline: var(--wp-border-frame-card) solid var(--wp-accent);
    outline-offset: var(--wp-border-frame-chip);
    box-shadow: var(--wp-elevation-card-lift-shadow);
    transform: translateY(calc(var(--wp-space-200) * -1));
  }

  .card[data-frame="locked"] .face {
    border-style: dashed;
  }

  /* A card that is out of play turns to the plain grey face. The words stay at full contrast. */
  .card[data-state="played"] .face,
  .card[data-state="discarded"] .face {
    --face-field: var(--wp-sys-card-nothing-field);
    --face-ink: var(--wp-sys-card-nothing-ink);
    --face-accent: var(--wp-sys-card-nothing-ink);
  }

  .card[data-state="discarded"] .face {
    border-style: dotted;
  }

  .card[data-state="duplicatedAs"] .face {
    border-style: double;
  }

  .card[data-state="playing"] .face {
    outline: var(--wp-border-frame-chip) dashed var(--wp-accent);
    outline-offset: var(--wp-border-frame-chip);
  }

  :global([data-theme="sunlight"]) .face {
    border-color: var(--wp-sys-card-frame);
  }
</style>
