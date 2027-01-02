<!--
  Putting cards in order (03 §5.9, Curse of the Prophet): the top cards of the
  draw pile, first to be drawn at the top. The first few are shown as small
  card faces, so "drawn first" is a thing to look at; under them the cards are
  compact rows with a handle. Drag the handle, or focus it and use the arrow
  keys; each move is said aloud, and a drop plays a haptic. The order is bound;
  the screen sends it. Views only (V2-17).
-->
<script lang="ts">
  import { tick } from "svelte";
  import type { CardView } from "../cards/cards.ts";
  import HiderCard from "../cards/HiderCard.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import Text from "../foundations/Text.svelte";

  interface Props {
    cards: readonly CardView[];
    /** Card ids, first to be drawn first. Starts as `cards`. */
    order?: readonly string[] | undefined;
    disabled?: boolean;
    /** How many of the first cards are shown as small faces. */
    faces?: number;
  }

  let { cards, order = $bindable(), disabled = false, faces = 3 }: Props = $props();

  const messages = getMessagesContext();
  const haptics = useHaptics();

  const ids = $derived(order ?? cards.map((card) => card.id));
  const rows = $derived(
    ids.flatMap((id) => {
      const card = cards.find((c) => c.id === id);
      return card === undefined ? [] : [card];
    }),
  );

  let list = $state<HTMLOListElement>();
  let dragging = $state<string | undefined>(undefined);
  let said = $state("");

  /** Moves a card to `to`, and says where it went. */
  function put(id: string, to: number): boolean {
    const from = ids.indexOf(id);
    const target = Math.min(Math.max(to, 0), ids.length - 1);
    if (from < 0 || from === target) return false;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(target, 0, id);
    order = next;
    const card = cards.find((c) => c.id === id);
    if (card !== undefined) {
      said = messages.resolve({
        key: "game.order.moved",
        params: { name: messages.resolve(card.name), position: target + 1, count: ids.length },
      });
    }
    return true;
  }

  async function key(event: KeyboardEvent, id: string): Promise<void> {
    if (disabled) return;
    const handle = event.currentTarget as HTMLElement;
    const at = ids.indexOf(id);
    const to = event.key === "ArrowUp" ? at - 1 : event.key === "ArrowDown" ? at + 1 : event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    if (put(id, to)) {
      haptics.selection();
      // The row moved in the page; the handle keeps the keyboard.
      await tick();
      handle.focus();
    }
  }

  // The row under the pointer is where the card goes.
  function over(y: number): number {
    const items = Array.from(list?.children ?? []);
    for (const [index, item] of items.entries()) {
      const box = item.getBoundingClientRect();
      if (y < box.top + box.height / 2) return index;
    }
    return items.length - 1;
  }

  function down(event: PointerEvent, id: string): void {
    if (disabled || event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragging = id;
  }

  function move(event: PointerEvent): void {
    if (dragging === undefined) return;
    if (put(dragging, over(event.clientY))) haptics.selection();
  }

  function up(): void {
    if (dragging === undefined) return;
    dragging = undefined;
    haptics.impact("light");
  }
</script>

<div class="order" data-testid="card-order" data-order={ids.join(",")}>
  <ol class="faces" aria-hidden="true">
    {#each rows.slice(0, faces) as card, index (card.id)}
      <li class="face">
        <HiderCard {card} density="thumb" />
        <Text msg={{ key: "game.order.position", params: { position: index + 1 } }} role="caption" tone="secondary" numeric />
      </li>
    {/each}
  </ol>

  <ol class="list" bind:this={list}>
    {#each rows as card, index (card.id)}
      <li class="row" data-testid="order-row" data-dragging={dragging === card.id || undefined}>
        <button
          type="button"
          class="handle"
          {disabled}
          aria-label={messages.resolve({ key: "game.order.handle", params: { name: messages.resolve(card.name), position: index + 1 } })}
          aria-describedby="order-help"
          onkeydown={(event) => key(event, card.id)}
          onpointerdown={(event) => down(event, card.id)}
          onpointermove={move}
          onpointerup={up}
          onpointercancel={up}
        >
          <span class="dots" aria-hidden="true">
            {#each [0, 1, 2, 3, 4, 5] as dot (dot)}<span></span>{/each}
          </span>
        </button>
        <Text msg={{ key: "game.order.position", params: { position: index + 1 } }} role="bodyStrong" numeric />
        <span class="name"><Text msg={card.name} role="body" /></span>
        {#if card.kind === "time_bonus" || card.kind === "time_bonus_pct"}
          <span class="value"><Text msg={card.text} role="callout" tone="secondary" /></span>
        {/if}
      </li>
    {/each}
  </ol>
  <VisuallyHidden><span id="order-help"><Text msg={{ key: "game.order.help" }} role="body" tone="inherit" /></span></VisuallyHidden>
  <VisuallyHidden><span aria-live="polite" data-testid="order-said">{said}</span></VisuallyHidden>
</div>

<style>
  .order {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
    min-inline-size: 0;
  }

  .faces {
    display: flex;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .face {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    min-inline-size: 0;
    align-items: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
    padding-inline-end: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .row[data-dragging] {
    background: var(--wp-sys-surface-sunken);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    inline-size: var(--wp-size-target-min);
    block-size: var(--wp-size-target-min);
    padding: 0;
    border: 0;
    border-radius: var(--wp-radius-md);
    background: transparent;
    color: var(--wp-sys-text-secondary);
    cursor: grab;
    touch-action: none;
  }

  .handle:focus-visible {
    outline: var(--wp-border-focus, 2px) solid var(--wp-accent-solid);
    outline-offset: -2px;
  }

  .handle:disabled {
    cursor: default;
    opacity: 0.4;
  }

  .dots {
    display: grid;
    grid-template-columns: repeat(2, 4px);
    gap: 3px;
  }

  .dots span {
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: currentColor;
  }

  .name {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .value {
    flex: 0 1 auto;
    max-inline-size: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
