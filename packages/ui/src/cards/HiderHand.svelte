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
  import HiderCard from "./HiderCard.svelte";

  interface Props {
    cards: readonly CardView[];
    limit: HandLimit;
    layout?: "fan" | "grid" | "list";
    display?: "docked" | "expanded";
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
    layout = "fan",
    display = "expanded",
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
      out.push({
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
  <span class="slots" aria-hidden="true" data-limit={atLimit || over > 0 ? "warning" : undefined} data-over={over > 0 || undefined}>
    {#each Array.from({ length: slots }, (_, index) => index) as index (index)}
      <span class="slot" data-filled={index < cards.length || undefined} data-excess={limit !== "unlimited" && index >= limit || undefined}></span>
    {/each}
  </span>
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
      <Banner tone="danger" title={{ key: "game.hand.over.title", params: { count: over } }} urgent />
    {/if}
  {:else}
    <header class="header">
      <Heading level={2} msg={{ key: "game.hand.title" }} id={`${ids}-title`} />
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
      <Banner tone="danger" title={{ key: "game.hand.over.title", params: { count: over } }} body={{ key: "game.hand.over.body" }} urgent />
    {:else if atLimit}
      <Banner tone="warning" title={{ key: "game.hand.full.title" }} />
    {/if}

    {#if cards.length === 0}
      <Text msg={{ key: "game.hand.empty" }} role="body" tone="secondary" />
    {:else}
      <!-- A row that scrolls has to be reachable with the keyboard. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <ul class="cards" data-layout={layout} aria-label={label} tabindex={layout === "fan" ? 0 : undefined}>
        {#each cards as card (card.id)}
          <li class="entry">
            <HiderCard
              {card}
              size={current}
              state={stateOf(card)}
              reason={reasonOf(card)}
              density={layout === "list" ? "listRow" : "hand"}
              actions={actionsOf(card)}
            />
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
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

  .cards {
    display: flex;
    margin: 0;
    padding: var(--wp-space-400) var(--wp-space-200) var(--wp-space-200);
    list-style: none;
    gap: var(--wp-space-300);
  }

  .cards[data-layout="fan"] {
    overflow-x: auto;
    scroll-snap-type: x proximity;
  }

  .cards[data-layout="fan"] .entry {
    flex: none;
    scroll-snap-align: center;
  }

  .cards[data-layout="grid"] {
    flex-wrap: wrap;
  }

  .cards[data-layout="list"] {
    flex-direction: column;
  }

  .entry {
    display: block;
  }
</style>
