<!--
  Choosing cards to pay a cost or to discard (04 §5.6): "2 cards", "a time
  bonus worth at least 20 minutes", "your whole hand". The running total is a
  status region, and a check shows when the cost is met. A card that cannot be
  used shows why and cannot be chosen. "Discard Me" pays a discard cost whole,
  so it has a shortcut.

  This judges nothing for the game: the server checks the payment. It only
  tells the hider whether what they chose looks like it meets the cost.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { type SizeName, sizeName } from "../game/game.ts";
  import type { TextContent } from "../msg.ts";
  import { type CardView, constraintStatus, type DiscardConstraint } from "./cards.ts";
  import HiderCard from "./HiderCard.svelte";

  interface Props {
    cards: readonly CardView[];
    constraint: DiscardConstraint;
    selected?: readonly string[];
    size?: SizeName | undefined;
    /** Cards that cannot be chosen, with the reason. */
    ineligible?: Readonly<Record<string, TextContent>> | undefined;
    /** The Discard Me card in the hand, if there is one. */
    discardMe?: string | undefined;
    disabled?: boolean;
  }

  let {
    cards,
    constraint,
    selected = $bindable([]),
    size,
    ineligible = {},
    discardMe,
    disabled = false,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const current = $derived<SizeName>(size ?? (game === undefined ? "medium" : sizeName(game.size)));
  const status = $derived(constraintStatus(cards, selected, constraint, current, discardMe));
  const progress = $derived<TextContent>(
    constraint.type === "minutes"
      ? { key: "game.cardSelect.minutes", params: { have: Temporal.Duration.from({ minutes: status.have }), need: Temporal.Duration.from({ minutes: status.need }) } }
      : constraint.type === "hand"
      ? { key: "game.cardSelect.hand", params: { have: status.have, need: status.need } }
      : { key: "game.cardSelect.count", params: { have: status.have, need: status.need } },
  );
  const state = $derived(status.satisfied ? "satisfied" : status.invalid ? "invalid" : "selecting");

  function toggle(id: string): void {
    if (disabled || ineligible[id] !== undefined) return;
    if (constraint.type === "hand") return;
    if (selected.includes(id)) {
      selected = selected.filter((other) => other !== id);
    } else if (constraint.type !== "count" || selected.length < constraint.count) {
      selected = [...selected, id];
    }
  }
</script>

<div class="grid" data-state={state}>
  <div class="status" role="status" data-state={state}>
    <Icon name={status.satisfied ? "ui.check" : status.invalid ? "ui.warning" : "card.deck"} size="md" />
    <Text msg={progress} role="bodyStrong" numeric />
    {#if status.satisfied}
      <Text msg={{ key: "game.cardSelect.met" }} role="callout" tone="success" />
    {/if}
  </div>

  {#if discardMe !== undefined && constraint.type !== "hand"}
    <Button
      label={{ key: "game.cardSelect.discardMe" }}
      variant="secondary"
      disabled={disabled}
      onPress={() => (selected = [discardMe])}
    />
  {/if}

  <ul class="cards" aria-label={messages.resolve({ key: "game.cardSelect.label" })}>
    {#each cards as card (card.id)}
      <li>
        <HiderCard
          {card}
          size={current}
          density="hand"
          state={ineligible[card.id] !== undefined ? "notPlayable" : constraint.type === "hand" || selected.includes(card.id) ? "selected" : "drawn"}
          reason={ineligible[card.id]}
          selectable={ineligible[card.id] === undefined && constraint.type !== "hand"}
          onPress={disabled || ineligible[card.id] !== undefined || constraint.type === "hand" ? undefined : () => toggle(card.id)}
        />
      </li>
    {/each}
  </ul>
</div>

<style>
  .grid {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    inline-size: 100%;
  }

  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
  }

  .status[data-state="satisfied"] {
    border-color: var(--wp-sys-status-success-fg);
    background: var(--wp-sys-status-success-container);
  }

  .status[data-state="invalid"] {
    border-style: dashed;
    border-color: var(--wp-sys-status-danger-fg);
    background: var(--wp-sys-status-danger-container);
  }

  .cards {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-300);
    margin: 0;
    padding: var(--wp-space-300) var(--wp-space-200) 0;
    list-style: none;
  }
</style>
