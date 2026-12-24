<!--
  A hider card (04 §5.9.5). The kind sets the face: a time bonus is an amber
  field with the value of the current size in large type and the S/M/L strip,
  a powerup is a blue field with a glyph, a curse is a navy field with a red
  header band and a boxed casting cost, and a card with no effect is grey.
  `state="deck"` (or no `card`) shows the back, which carries no content.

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
  import { extraOf, KIND_ICONS, summaryOf } from "./card-text.ts";

  interface Props {
    /** Absent for a face-down card: there is nothing to show. */
    card?: CardView | undefined;
    size?: SizeName | undefined;
    state?: CardState;
    density?: CardDensity;
    /** Shows the S/M/L strip of a time bonus in every density. */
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
  const showStrip = $derived(
    card?.bonus !== undefined && (density === "full" || showAllSizes),
  );
  const summary = $derived(
    summaryOf(messages, card, state, { reason, copyOf }),
  );
  const extra = $derived(extraOf(messages, card, state, { reason, copyOf }));
  const toggled = $derived(selectable ? state === "selected" : undefined);
  const shownActions = $derived(density === "thumb" || faceDown ? [] : actions);
  const longBody = $derived(density === "full");
  const frame = $derived(
    state === "selected" ? "selected" : state === "notPlayable" ? "locked" : "plain",
  );
</script>

{#snippet face(hidden: boolean)}
  <span
    class="face"
    data-kind={faceDown ? "back" : card?.kind}
    data-density={density}
    data-state={state}
    aria-hidden={hidden ? "true" : undefined}
  >
    {#if faceDown || card === undefined}
      <span class="emblem"><Icon name="card.deck" size={density === "thumb" ? "md" : "xl"} /></span>
    {:else}
      {#if card.expansion === true && density !== "thumb"}
        <span class="exp"><Text msg={{ key: "game.card.expansion" }} role="caption" tone="inherit" /></span>
      {/if}
      {#if card.kind === "curse"}
        <span class="band">
          <Icon name="card.curse" size="sm" />
          {#if density !== "thumb"}
            <Text msg={card.name} role="cardTitle" tone="inherit" />
          {/if}
        </span>
      {:else}
        <span class="head">
          {#if card.kind === "powerup"}
            <span class="hex"><Icon name={KIND_ICONS[card.kind]} size={density === "thumb" ? "sm" : "md"} /></span>
          {:else if card.kind === "time_bonus" || card.kind === "time_bonus_pct"}
            <Icon name="card.timeBonus" size={density === "thumb" ? "sm" : "md"} />
          {/if}
          {#if density !== "thumb"}
            <Text msg={card.name} role={density === "full" ? "cardTitle" : "bodyStrong"} uppercase tone="inherit" />
          {/if}
        </span>
      {/if}

      {#if bonus !== undefined}
        <span class="value">
          <Text msg={{ key: "game.card.bonus.value", params: { value: bonus } }} role={density === "thumb" ? "bodyStrong" : "display"} tone="inherit" numeric />
        </span>
      {:else if card.percent !== undefined}
        <span class="value">
          <Text msg={{ key: "game.card.bonus.percent", params: { percent: card.percent } }} role={density === "thumb" ? "bodyStrong" : "display"} tone="inherit" numeric />
        </span>
      {/if}

      {#if density !== "thumb" && card.kind !== "time_bonus" && card.kind !== "time_bonus_pct"}
        <span class="body">
          <Text msg={card.text} role="cardBody" tone="inherit" maxLines={longBody ? undefined : density === "listRow" ? 2 : 4} />
        </span>
      {/if}

      {#if showStrip && card.bonus !== undefined}
        <span class="strip">
          {#each SIZE_NAMES as name (name)}
            <span class="cell" data-current={name === current || undefined}>
              <span class="letter"><Text msg={{ key: SIZE_LETTER_KEYS[name] }} role="caption" tone="inherit" /></span>
              <Text msg={{ key: "game.card.bonus.short", params: { value: card.bonus[name] } }} role={name === current ? "bodyStrong" : "body"} tone="inherit" numeric />
            </span>
          {/each}
        </span>
      {/if}

      {#if card.kind === "curse" && card.cost !== undefined && density === "full"}
        <span class="cost">
          <Text msg={{ key: "game.card.castingCost" }} role="label" tone="inherit" />
          <Text msg={card.cost} role="cardBody" tone="inherit" />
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
    inline-size: min(100%, 22rem);
  }

  .card[data-density="hand"] {
    inline-size: 9rem;
  }

  .card[data-density="thumb"] {
    inline-size: 4.5rem;
  }

  .card[data-density="listRow"] {
    inline-size: 100%;
  }

  .static {
    display: block;
  }

  .card :global(.pressable) {
    display: block;
    inline-size: 100%;
    text-align: start;
  }

  .face {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-300);
    border: var(--wp-border-frame-card) solid var(--wp-sys-card-frame);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--face-field);
    color: var(--face-ink);
    --face-field: var(--wp-sys-card-nothing-field);
    --face-ink: var(--wp-sys-card-nothing-ink);
  }

  .face[data-kind="time_bonus"] {
    --face-field: var(--wp-sys-card-time-bonus-field);
    --face-ink: var(--wp-sys-card-time-bonus-ink);
  }

  .face[data-kind="time_bonus_pct"] {
    --face-field: var(--wp-sys-card-time-bonus-pct-field);
    --face-ink: var(--wp-sys-card-time-bonus-pct-ink);
  }

  .face[data-kind="powerup"] {
    --face-field: var(--wp-sys-card-powerup-field);
    --face-ink: var(--wp-sys-card-powerup-ink);
  }

  .face[data-kind="curse"] {
    --face-field: var(--wp-sys-card-curse-field);
    --face-ink: var(--wp-sys-card-curse-ink);
  }

  /* The back: the logo badge, navy with the hexagon emblem. */
  .face[data-kind="back"] {
    --face-field: var(--wp-sys-surface-badge-field);
    --face-ink: var(--wp-sys-surface-badge-frame);
    align-items: center;
    justify-content: center;
  }

  .face[data-density="thumb"] {
    aspect-ratio: 5 / 7;
  }

  .face[data-density="hand"] {
    min-block-size: 12rem;
  }

  .face[data-density="thumb"] {
    padding: var(--wp-space-100);
    gap: var(--wp-space-050);
    align-items: center;
    justify-content: center;
    text-align: center;
  }

  .face[data-density="listRow"] {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-400);
  }

  .face[data-density="hand"] {
    padding: var(--wp-space-200);
  }

  .head,
  .band {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .band {
    margin: calc(var(--wp-space-300) * -1) calc(var(--wp-space-300) * -1) 0;
    padding: var(--wp-space-200) var(--wp-space-300);
    background: var(--wp-sys-card-curse-band);
    color: var(--wp-sys-card-curse-on-band);
    border-start-start-radius: var(--wp-shape-badge-inner-radius);
    border-start-end-radius: var(--wp-shape-badge-inner-radius);
  }

  .face[data-density="hand"] .band {
    margin: calc(var(--wp-space-200) * -1) calc(var(--wp-space-200) * -1) 0;
    padding: var(--wp-space-100) var(--wp-space-200);
  }

  .face[data-density="thumb"] .band {
    margin: 0;
    padding: var(--wp-space-050) var(--wp-space-100);
    border-radius: var(--wp-radius-xs);
  }

  .face[data-density="listRow"] .band {
    margin: 0;
    border-radius: var(--wp-radius-sm);
  }

  .hex {
    display: inline-flex;
    padding: var(--wp-space-100);
    background: var(--wp-sys-card-powerup-ink);
    color: var(--wp-sys-card-powerup-field);
    clip-path: var(--wp-shape-hexagon-clip-path);
  }

  .value {
    display: block;
    text-align: center;
  }

  .body {
    display: block;
  }

  .strip {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200) var(--wp-space-300);
    padding-block-start: var(--wp-space-200);
    border-block-start: var(--wp-border-frame-chip) solid currentColor;
  }

  .cell {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding-inline-end: var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
  }

  .letter {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 1.5rem;
    block-size: 1.5rem;
    border: var(--wp-border-frame-chip) solid currentColor;
    border-radius: var(--wp-radius-pill);
  }

  /* The size of this game: a filled cell. */
  .cell[data-current] {
    background: var(--wp-sys-card-time-bonus-ink);
    color: var(--wp-sys-card-time-bonus-field);
  }

  .cost {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    padding: var(--wp-space-200);
    border: var(--wp-border-frame-chip) solid currentColor;
    border-radius: var(--wp-radius-sm);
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
    background: var(--wp-sys-card-frame);
    color: var(--wp-sys-card-time-bonus-ink);
  }

  .note {
    display: block;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .card[data-density="hand"] .actions {
    flex-direction: column;
    align-items: stretch;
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
  }

  .card[data-state="played"] .band,
  .card[data-state="discarded"] .band {
    background: var(--wp-sys-card-nothing-ink);
    color: var(--wp-sys-card-nothing-field);
  }

  .card[data-state="played"] .hex,
  .card[data-state="discarded"] .hex {
    background: var(--wp-sys-card-nothing-ink);
    color: var(--wp-sys-card-nothing-field);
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

  .face {
    transition: transform var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  :global([data-theme="sunlight"]) .face {
    border-color: var(--wp-sys-card-frame);
  }
</style>
