<!--
  "Draw N, keep K" after an answered question (04 §5.9.6). The cards arrive
  face-down, flip, and the hider taps the ones to keep. Confirm stays off
  until exactly K are chosen ("keep all" and nothing to choose need no taps).
  The counter is a status region, so each change is read out.

  It shows the offer and nothing the server has not already dealt. How many
  cards the hand holds and how many it may hold are counts: the picker needs
  them to lead into the "Hand full" step, not the ids of the hand.

  `stage`: `dealing` (face-down), `choosing`, `confirming` (sent, waiting for
  the server), `overflow` (kept, but the hand is over the limit: play or
  discard, in the `children` slot, usually the HandTray), `done` and `error`.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Banner from "../feedback/Banner.svelte";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import TimerChip from "../time/TimerChip.svelte";
  import type { CardView, HandLimit } from "./cards.ts";
  import { overflowOf } from "./cards.ts";
  import HiderCard from "./HiderCard.svelte";

  type Stage = "dealing" | "choosing" | "confirming" | "overflow" | "done" | "error";
  type Mode = "normal" | "keepAll" | "searchDeck";
  type Layout = "auto" | "fan" | "scroll" | "grid" | "list";

  interface Props {
    /** The cards of this offer. */
    drawn: readonly CardView[];
    /** How many to keep. Ignored when the mode keeps all. */
    keep: number;
    mode?: Mode;
    /** "Round 2 of 3" of a repeated reward. */
    round?: { readonly index: number; readonly total: number } | undefined;
    stage?: Stage;
    /** How many cards the hand holds now, before the keep. */
    handCount: number;
    handLimit: HandLimit;
    /** The ids kept so far. */
    selected?: readonly string[];
    layout?: Layout;
    /** When the offer lapses, if it does. */
    pickBy?: Temporal.Instant | undefined;
    onConfirm: (kept: readonly string[]) => void;
    onRetry?: (() => void) | undefined;
    /** The "Hand full" step. */
    children?: Snippet | undefined;
  }

  let {
    drawn,
    keep,
    mode = "normal",
    round,
    stage = "choosing",
    handCount,
    handLimit,
    selected = $bindable([]),
    layout = "auto",
    pickBy,
    onConfirm,
    onRetry,
    children,
  }: Props = $props();

  const messages = getMessagesContext();
  const keepAll = $derived(mode === "keepAll");
  const target = $derived(keepAll ? drawn.length : Math.min(keep, drawn.length));
  const revealed = $derived(stage !== "dealing");
  const chosen = $derived(keepAll ? drawn.map((card) => card.id) : selected);
  const missing = $derived(Math.max(0, target - chosen.length));
  const shape = $derived<Exclude<Layout, "auto">>(
    layout !== "auto" ? layout : drawn.length <= 5 ? "fan" : "scroll",
  );
  const overflow = $derived(overflowOf(handCount + target, handLimit));
  const locked = $derived(stage !== "choosing");

  const title = $derived<TextContent>(
    mode === "searchDeck"
      ? { key: "game.draw.titleSearch", params: { keep: target } }
      : keepAll
      ? { key: "game.draw.titleAll", params: { draw: drawn.length } }
      : { key: "game.draw.title", params: { draw: drawn.length, keep: target } },
  );
  const counter = $derived<TextContent>({
    key: "game.draw.counter",
    params: { kept: chosen.length, keep: target },
  });

  function toggle(id: string): void {
    if (locked || keepAll) return;
    if (selected.includes(id)) {
      selected = selected.filter((other) => other !== id);
    } else if (target === 1) {
      selected = [id];
    } else if (selected.length < target) {
      selected = [...selected, id];
    }
  }

  const ids = $props.id();
</script>

<section class="picker" aria-labelledby={`${ids}-title`} data-stage={stage} data-mode={mode}>
  <header class="header">
    <Heading level={2} msg={title} id={`${ids}-title`} />
    {#if round !== undefined}
      <Text msg={{ key: "game.draw.round", params: { index: round.index, total: round.total } }} role="callout" tone="secondary" numeric />
    {/if}
    {#if pickBy !== undefined && stage === "choosing"}
      <TimerChip kind="generic" label={{ key: "game.draw.pickBy" }} deadline={pickBy} />
    {/if}
  </header>

  <!-- A row that scrolls has to be reachable with the keyboard. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <ul class="cards" data-layout={shape} aria-label={messages.resolve({ key: "game.draw.cardsLabel" })} tabindex={shape === "scroll" ? 0 : undefined}>
    {#each drawn as card, index (card.id)}
      <li class="slot" data-index={index} data-revealed={revealed || undefined}>
        <HiderCard
          {card}
          state={!revealed ? "deck" : chosen.includes(card.id) ? "selected" : "drawn"}
          density={shape === "list" ? "listRow" : "hand"}
          selectable={!keepAll && !locked && revealed}
          onPress={revealed && !keepAll && !locked ? () => toggle(card.id) : undefined}
        />
      </li>
    {/each}
  </ul>

  {#if stage === "error"}
    <Banner
      tone="danger"
      title={{ key: "game.draw.error.title" }}
      body={{ key: "game.draw.error.body" }}
      actions={onRetry === undefined ? [] : [{ label: { key: "game.draw.error.retry" }, onPress: onRetry }]}
      urgent
    />
  {/if}

  <div class="counter" role="status">
    {#if stage === "choosing" || stage === "confirming"}
      <Text msg={counter} role="bodyStrong" numeric />
    {:else if stage === "done"}
      <Text msg={{ key: "game.draw.done", params: { kept: chosen.length } }} role="bodyStrong" numeric />
    {/if}
  </div>

  {#if stage === "overflow"}
    <Banner
      tone="warning"
      title={{ key: "game.draw.overflow.title", params: { count: Math.max(1, overflow) } }}
      body={{ key: "game.draw.overflow.body" }}
      urgent
    />
    {@render children?.()}
  {:else if stage === "choosing" || stage === "confirming" || stage === "dealing"}
    <Button
      label={{ key: "game.draw.confirm", params: { count: target } }}
      size="lg"
      fullWidth
      loading={stage === "confirming"}
      disabled={stage !== "choosing" || missing > 0}
      disabledReason={stage === "choosing" && missing > 0
      ? { key: "game.draw.missing", params: { count: missing } }
      : undefined}
      onPress={() => onConfirm(chosen)}
    />
  {/if}
</section>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--wp-space-200) var(--wp-space-400);
  }

  .cards {
    display: flex;
    margin: 0;
    padding: var(--wp-space-400) var(--wp-space-200) var(--wp-space-200);
    list-style: none;
    gap: var(--wp-space-200);
  }

  .cards[data-layout="fan"] {
    justify-content: center;
    flex-wrap: wrap;
  }

  .cards[data-layout="scroll"] {
    overflow-x: auto;
    scroll-snap-type: x mandatory;
  }

  .cards[data-layout="scroll"] .slot {
    flex: none;
    scroll-snap-align: center;
  }

  .cards[data-layout="grid"] {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    justify-items: center;
  }

  .cards[data-layout="list"] {
    flex-direction: column;
  }

  .slot {
    display: block;
  }

  .slot[data-revealed] {
    animation: flip var(--wp-motion-duration-slow) var(--wp-motion-easing-emphasized) both;
  }

  .slot[data-index="1"][data-revealed] {
    animation-delay: var(--wp-motion-duration-fast);
  }

  .slot[data-index="2"][data-revealed] {
    animation-delay: var(--wp-motion-duration-base);
  }

  .slot[data-index="3"][data-revealed] {
    animation-delay: var(--wp-motion-duration-slow);
  }

  .slot[data-index="4"][data-revealed] {
    animation-delay: var(--wp-motion-duration-deliberate);
  }

  @keyframes flip {
    from {
      transform: scaleX(0);
    }

    to {
      transform: scaleX(1);
    }
  }

  .counter {
    min-block-size: 1.5rem;
  }
</style>
