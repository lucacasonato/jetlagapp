<!--
  One card type in the deck builder (03 §4.2 step 3). A card with one copy is a
  switch: in or out. A card with more has a count, which is out at zero. What
  the map or the card itself says about leaving it out is under the name, as
  text. The count is a spinbutton, like Stepper: the arrow keys, Home and End
  change it, and each button is named for the card.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import Switch from "../inputs/Switch.svelte";
  import StepButton from "../inputs/StepButton.svelte";
  import { stepBy } from "../inputs/slider.ts";
  import type { DeckCardModel } from "./deck.ts";

  interface Props {
    card: DeckCardModel;
    onCount: (count: number) => void;
  }

  const { card, onCount }: Props = $props();

  const messages = getMessagesContext();
  const nameId = $props.id();
  const out = $derived(card.count === 0);

  function set(next: number): void {
    const count = Math.min(card.max, Math.max(0, next));
    if (count !== card.count) onCount(count);
  }

  function keydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowUp":
      case "ArrowRight":
        set(stepBy(card.count, 1, 0, card.max, 1));
        break;
      case "ArrowDown":
      case "ArrowLeft":
        set(stepBy(card.count, -1, 0, card.max, 1));
        break;
      case "Home":
        set(0);
        break;
      case "End":
        set(card.max);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  const valueText = $derived({
    key: "rooms.deck.card.copies",
    params: { count: card.count, max: card.max },
  });
  const shown = $derived({ key: "rooms.deck.card.count", params: { count: card.count } });
</script>

<li class="row" data-out={out || undefined} data-testid={`deck-card-${card.id}`}>
  {#if card.max === 1}
    <Switch label={card.name} checked={!out} onChange={(checked) => set(checked ? 1 : 0)} />
  {:else}
    <div class="line">
      <Text id={nameId} msg={card.label ?? card.name} />
      <div class="count" role="group" aria-label={messages.resolve(card.name)}>
        <StepButton direction={-1} subject={card.name} disabled={out} onPress={() => set(card.count - 1)} />
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div
          class="value"
          role="spinbutton"
          tabindex="0"
          aria-label={messages.resolve(card.name)}
          aria-valuemin={0}
          aria-valuemax={card.max}
          aria-valuenow={card.count}
          aria-valuetext={messages.resolve(valueText)}
          onkeydown={keydown}
        >
          <Text msg={shown} role="bodyStrong" numeric />
        </div>
        <StepButton direction={1} subject={card.name} disabled={card.count >= card.max} onPress={() => set(card.count + 1)} />
      </div>
    </div>
  {/if}
  {#if card.advice.length > 0}
    <div class="notes">
      {#each card.advice as advice (advice.id)}
        <span class="advice" data-source={advice.source}>
          <Text msg={advice.text} role="footnote" tone={advice.source === "map" ? "warning" : "secondary"} />
        </span>
      {/each}
    </div>
  {/if}
</li>

<style>
  .row {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    padding-block: var(--wp-space-100);
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .row:last-child {
    border-block-end: 0;
  }

  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
  }

  .count {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .value {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    border-radius: var(--wp-radius-md);
  }

  .value:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
  }

  /* Footnote text at the body's line height, not the loose one of a lone caption. */
  .advice,
  .advice :global(.text) {
    line-height: 1.4;
  }

  .notes {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
    padding-block-end: var(--wp-space-100);
  }

  /* A card that is out reads as left out: its name is dimmed, the switch says so too. */
  .row[data-out] .line > :global(.text),
  .row[data-out] :global(label .text:first-child) {
    color: var(--wp-sys-text-secondary);
  }
</style>
