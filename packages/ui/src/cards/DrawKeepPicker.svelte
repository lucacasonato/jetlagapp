<!--
  "Draw N, keep K" after an answered question (04 §5.9.6). The cards arrive
  face-down, flip, and the hider taps the ones to keep. Confirm stays off
  until exactly K are chosen ("keep all" and nothing to choose need no taps).
  The counter is a status region, so each change is read out.

  On a phone the cards are a carousel: one full-size card in the middle, the
  neighbours peeking, a tap on the middle card keeps it. Wider, they are a
  wrapping row. The cards are dealt from above and turn over one after
  another; with reduced motion they cross-fade. What was drawn is announced.

  It shows the offer and nothing the server has not already dealt. How many
  cards the hand holds and how many it may hold are counts: the picker needs
  them to lead into the "Hand full" step, not the ids of the hand.

  `stage`: `dealing` (face-down), `choosing`, `confirming` (sent, waiting for
  the server), `overflow` (kept, but the hand is over the limit: play or
  discard, in the `children` slot, usually the HandTray), `done` and `error`.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Banner from "../feedback/Banner.svelte";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import TimerChip from "../time/TimerChip.svelte";
  import type { CardView, HandLimit } from "./cards.ts";
  import { overflowOf } from "./cards.ts";
  import CardCarousel from "./CardCarousel.svelte";
  import FlipCard from "./FlipCard.svelte";
  import HiderCard from "./HiderCard.svelte";

  type Stage = "dealing" | "choosing" | "confirming" | "overflow" | "done" | "error";
  type Mode = "normal" | "keepAll" | "searchDeck";
  /** `auto` is a carousel on a phone and a row when wider; `list` is for large text. */
  type Layout = "auto" | "carousel" | "grid" | "list";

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
  const announcer = getAnnouncer();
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

  // What was drawn is said once, when the cards turn.
  $effect(() => {
    if (!revealed || drawn.length === 0) return;
    const names = new Intl.ListFormat(messages.locale, { type: "conjunction" }).format(
      drawn.map((card) => messages.resolve(card.name)),
    );
    announcer.announce(
      { key: "game.draw.announce", params: { count: drawn.length, names } },
      { once: `draw:${drawn.map((card) => card.id).join(",")}` },
    );
  });

  const ids = $props.id();
</script>

{#snippet dealt(card: CardView, index: number, density: "full" | "hand")}
  <FlipCard faceUp={revealed} {index}>
    {#snippet back()}
      <HiderCard state="deck" {density} />
    {/snippet}
    {#snippet front()}
      <HiderCard
        {card}
        state={chosen.includes(card.id) ? "selected" : "drawn"}
        {density}
        selectable={!keepAll && !locked && revealed}
        onPress={revealed && !keepAll && !locked ? () => toggle(card.id) : undefined}
      />
    {/snippet}
  </FlipCard>
{/snippet}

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

  {#if layout === "list"}
    <ul class="list" aria-label={messages.resolve({ key: "game.draw.cardsLabel" })}>
      {#each drawn as card (card.id)}
        <li>
          <HiderCard
            {card}
            state={!revealed ? "deck" : chosen.includes(card.id) ? "selected" : "drawn"}
            density="listRow"
            selectable={!keepAll && !locked && revealed}
            onPress={revealed && !keepAll && !locked ? () => toggle(card.id) : undefined}
          />
        </li>
      {/each}
    </ul>
  {:else}
    <CardCarousel count={drawn.length} label={{ key: "game.draw.cardsLabel" }} mode={layout === "grid" ? "row" : layout === "carousel" ? "carousel" : "auto"}>
      {#snippet slide(index, carousel)}
        {@render dealt(drawn[index]!, index, carousel ? "full" : "hand")}
      {/snippet}
    </CardCarousel>
  {/if}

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

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .counter {
    min-block-size: 1.5rem;
  }
</style>
