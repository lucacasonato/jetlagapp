<!--
  The hider's hand (04 §5.9.7), used through `HandTray`. Docked it is a strip
  with the count, the time in hand and a thumbnail per card. Expanded it shows
  the cards with their actions and the limit as slots: "5 / 6" with empty
  outlines. At the limit the slots turn to warning. Over it (briefly, until the
  hider plays or discards) a banner says how many to discard, and each card
  offers Discard.
-->
<script lang="ts">
  import Banner from "../feedback/Banner.svelte";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { type SizeName, sizeName } from "../game/game.ts";
  import {
    bonusTotal as totalOf,
    type CardAction,
    type CardPlayability,
    type CardView,
    type HandLimit,
    overflowOf,
  } from "./cards.ts";
  import Button from "../actions/Button.svelte";
  import { buttonVariant } from "../internal/actions.ts";
  import CardCarousel from "./CardCarousel.svelte";
  import HiderCard from "./HiderCard.svelte";

  interface Props {
    cards: readonly CardView[];
    limit: HandLimit;
    layout?: "carousel" | "grid" | "list";
    display?: "docked" | "expanded";
    /** The "Hand" heading. A screen that already has the title turns it off. */
    showTitle?: boolean;
    size?: SizeName | undefined;
    playability?: Readonly<Record<string, CardPlayability>>;
    bonusTotal?: Temporal.Duration | undefined;
    onPlay?: ((id: string) => void) | undefined;
    onDiscard?: ((id: string) => void) | undefined;
    onDetails?: ((id: string) => void) | undefined;
    onExpand?: (() => void) | undefined;
    onCollapse?: (() => void) | undefined;
  }

  const {
    cards,
    limit,
    layout = "carousel",
    display = "expanded",
    showTitle = true,
    size,
    playability = {},
    bonusTotal,
    onPlay,
    onDiscard,
    onDetails,
    onExpand,
    onCollapse,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const current = $derived<SizeName>(size ?? (game === undefined ? "medium" : sizeName(game.size)));
  const total = $derived(bonusTotal ?? totalOf(cards, current));
  const hasBonus = $derived(cards.some((card) => card.bonus !== undefined));
  const over = $derived(overflowOf(cards.length, limit));
  const atLimit = $derived(limit !== "unlimited" && cards.length === limit);
  const slots = $derived(
    limit === "unlimited" ? cards.length : Math.min(Math.max(limit, cards.length), 12),
  );
  const count = $derived<{ key: string; params: Record<string, unknown> }>(
    limit === "unlimited"
      ? { key: "game.hand.countUnlimited", params: { count: cards.length } }
      : { key: "game.hand.count", params: { count: cards.length, limit } },
  );
  const label = $derived(
    messages.resolve({
      key: hasBonus ? "game.hand.labelBonus" : "game.hand.label",
      params: {
        count: cards.length,
        limit: limit === "unlimited" ? 0 : limit,
        unlimited: limit === "unlimited" ? "yes" : "no",
        bonus: total,
      },
    }),
  );
  const ids = $props.id();

  function actionsOf(card: CardView): CardAction[] {
    const out: CardAction[] = [];
    const can = playability[card.id];
    if ((card.kind === "powerup" || card.kind === "curse") && onPlay !== undefined) {
      out.push({
        id: "play",
        label: { key: card.kind === "curse" ? "game.hand.cast" : "game.hand.play" },
        variant: "primary",
        onPress: () => onPlay(card.id),
        disabled: can !== undefined && !can.playable,
        disabledReason: can !== undefined && !can.playable ? can.reason : undefined,
      });
    }
    if (over > 0 && onDiscard !== undefined) {
      // Over the limit Discard is the main action: first in this list is last
      // in the carousel's row.
      out.unshift({
        id: "discard",
        label: { key: "game.hand.discard" },
        variant: "destructive",
        onPress: () => onDiscard(card.id),
      });
    }
    if (onDetails !== undefined) {
      out.push({ id: "details", label: { key: "game.hand.details" }, variant: "text", onPress: () => onDetails(card.id) });
    }
    return out;
  }

  function stateOf(card: CardView): "inHand" | "playable" | "notPlayable" {
    const can = playability[card.id];
    if (card.kind !== "powerup" && card.kind !== "curse") return "inHand";
    if (can === undefined || can.playable) return "playable";
    return "notPlayable";
  }

  function reasonOf(card: CardView) {
    const can = playability[card.id];
    return can !== undefined && !can.playable ? can.reason : undefined;
  }
</script>

{#snippet slotsRow()}
  <span class="slots" aria-hidden="true" data-limit={atLimit && over === 0 ? "warning" : undefined} data-over={over > 0 || undefined}>
    {#each Array.from({ length: slots }, (_, index) => index) as index (index)}
      <span class="slot" data-filled={index < cards.length || undefined} data-excess={limit !== "unlimited" && index >= limit || undefined}></span>
    {/each}
  </span>
{/snippet}

{#snippet entry(card: CardView, density: "full" | "hand", withActions: boolean)}
  <HiderCard
    {card}
    size={current}
    state={stateOf(card)}
    reason={reasonOf(card)}
    {density}
    actions={withActions ? actionsOf(card) : []}
  />
{/snippet}

<!-- On a phone the actions of the card in the middle sit under the pager,
     the primary one at the end. Details is a real button here, not a bare link. -->
{#snippet activeActions(index: number, carousel: boolean)}
  {#if carousel && cards[index] !== undefined && actionsOf(cards[index]!).length > 0}
    <div class="active-actions">
        {#each actionsOf(cards[index]!).toReversed() as action (action.id)}
          <Button
            label={action.label}
            variant={action.id === "details" ? "secondary" : buttonVariant(action.variant, "secondary")}
            size="lg"
            fullWidth
            disabled={action.disabled ?? false}
            disabledReason={action.disabledReason}
            onPress={action.onPress}
          />
        {/each}
    </div>
  {/if}
{/snippet}

<section class="hand" aria-label={label} data-display={display} data-limit-state={over > 0 ? "over" : atLimit ? "at" : "ok"}>
  {#if display === "docked"}
    <!-- The name is what the strip shows, then the full summary and what the button does, as hidden text. -->
    <Pressable onPress={onExpand} radius="lg">
      <span class="strip">
        <Icon name="card.deck" size="md" />
        <Text msg={count} role="bodyStrong" numeric />
        {@render slotsRow()}
        {#if hasBonus}
          <Text msg={{ key: "game.hand.bonus", params: { bonus: total } }} role="callout" tone="secondary" numeric />
        {/if}
        <span class="thumbs" aria-hidden="true">
          {#each cards as card (card.id)}
            <HiderCard {card} density="thumb" state="inHand" size={current} />
          {/each}
        </span>
        <VisuallyHidden><Text msg={{ key: "game.hand.open", params: { summary: label } }} role="caption" /></VisuallyHidden>
      </span>
    </Pressable>
    {#if over > 0}
      <Banner tone="warning" title={{ key: "game.hand.over.title", params: { count: over } }} urgent />
    {/if}
  {:else}
    <header class="header">
      {#if showTitle}
        <Heading level={2} msg={{ key: "game.hand.title" }} id={`${ids}-title`} />
      {/if}
      <span class="meta" aria-hidden="true">
        <Text msg={count} role="bodyStrong" numeric />
        {@render slotsRow()}
        {#if hasBonus}
          <Text msg={{ key: "game.hand.bonus", params: { bonus: total } }} role="callout" tone="secondary" numeric />
        {/if}
      </span>
      {#if onCollapse !== undefined}
        <Pressable label={{ key: "game.hand.close" }} onPress={onCollapse} radius="pill">
          <span class="close"><Icon name="ui.close" size="md" /></span>
        </Pressable>
      {/if}
    </header>

    {#if over > 0}
      <Banner tone="warning" title={{ key: "game.hand.over.title", params: { count: over } }} body={{ key: "game.hand.over.body" }} urgent />
    {:else if atLimit}
      <Banner tone="warning" title={{ key: "game.hand.full.title" }} />
    {/if}

    {#if cards.length === 0}
      <Text msg={{ key: "game.hand.empty" }} role="body" tone="secondary" />
    {:else}
      {#if layout === "list"}
        <ul class="list" aria-label={label}>
          {#each cards as card (card.id)}
            <li>
              <HiderCard {card} size={current} state={stateOf(card)} reason={reasonOf(card)} density="listRow" actions={actionsOf(card)} />
            </li>
          {/each}
        </ul>
      {:else}
        <CardCarousel
          count={cards.length}
          label={{ key: "game.hand.cardsLabel" }}
          mode={layout === "grid" ? "row" : "auto"}
          footer={activeActions}
        >
          {#snippet slide(index, carousel)}
            {@render entry(cards[index]!, carousel ? "full" : "hand", !carousel)}
          {/snippet}
        </CardCarousel>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .active-actions {
    display: flex;
    gap: var(--wp-space-200);
    margin-block-start: var(--wp-space-200);
  }

  .active-actions > :global(*) {
    flex: 1 1 0;
    min-inline-size: 0;
  }

  .hand {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .hand[data-display="docked"] :global(.pressable) {
    display: block;
    inline-size: 100%;
    text-align: start;
  }

  .strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .thumbs {
    display: flex;
    gap: var(--wp-space-100);
    margin-inline-start: auto;
  }

  .thumbs :global(.card[data-density="thumb"]) {
    inline-size: 2.25rem;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-400);
  }

  .meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
  }

  .close {
    display: inline-flex;
    padding: var(--wp-space-200);
  }

  .slots {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  /* An empty slot is an outline of a card, a full one is solid. */
  .slot {
    inline-size: 0.75rem;
    block-size: 1rem;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-xs);
  }

  .slot[data-filled] {
    background: var(--wp-sys-border-strong);
  }

  .slots[data-limit="warning"] .slot {
    border-color: var(--wp-sys-status-warning-fg);
  }

  .slots[data-limit="warning"] .slot[data-filled] {
    background: var(--wp-sys-status-warning-fg);
  }

  .slots[data-over] .slot[data-excess] {
    border-color: var(--wp-sys-status-danger-fg);
    background: var(--wp-sys-status-danger-fg);
    border-style: dashed;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
