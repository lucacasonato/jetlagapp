<!--
  A coin that shows a result (04 §5.6, Curse of the Oracle). Like the
  `DiceRoller` it flips nothing: the result is what the server says, or the
  side a player saw on a physical coin and typed in. `called` is the side the
  seekers predicted: when both are known, the card says whether the call was
  right, in words as well as by mark. Heads and tails are told apart by the
  word and a mark of a different shape, never by colour.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Tag from "../display/Tag.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { COIN_SIDES, type CoinSide, type RollSource } from "./dice.ts";

  interface Props {
    label: TextContent;
    result: CoinSide | null;
    source?: RollSource | undefined;
    /** The server is flipping: waiting for the result. */
    flipping?: boolean | undefined;
    /** What the seekers called. */
    called?: CoinSide | undefined;
    onFlip?: (() => void) | undefined;
    onEnter?: ((side: CoinSide) => void) | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
  }

  const {
    label,
    result,
    source,
    flipping = false,
    called,
    onFlip,
    onEnter,
    disabled = false,
    disabledReason,
  }: Props = $props();

  const messages = getMessagesContext();
  const SIDE_KEYS = { heads: "game.coin.heads", tails: "game.coin.tails" } as const;
  const phase = $derived(result !== null ? "result" : flipping ? "flipping" : "idle");
  const correct = $derived(result !== null && called !== undefined ? result === called : undefined);
  const name = $derived(
    messages.resolve(
      result === null
        ? { key: flipping ? "game.coin.labelFlipping" : "game.coin.labelIdle", params: { label: messages.resolve(label) } }
        : { key: "game.coin.labelResult", params: { label: messages.resolve(label), side: messages.resolve({ key: SIDE_KEYS[result] }) } },
    ),
  );
  let entering = $state(false);
  const ids = $props.id();
</script>

<section class="coin" aria-labelledby={`${ids}-name`} data-state={phase}>
  <Text msg={label} role="callout" tone="secondary" id={`${ids}-name`} />

  <div class="stage">
    <span class="disc" role="img" aria-label={name} aria-busy={flipping} data-state={phase} data-side={result ?? undefined}>
      <span class="inner" aria-hidden="true">
        {#if result === null}
          <Icon name="dice.coin" size="xl" />
        {:else}
          <Icon name={result === "heads" ? "dice.coin" : "card.curse"} size="lg" />
          <Text msg={{ key: SIDE_KEYS[result] }} role="label" tone="inherit" />
        {/if}
      </span>
    </span>

    <div class="result" role="status">
      {#if result !== null}
        <Text msg={{ key: SIDE_KEYS[result] }} role="title2" />
        {#if source !== undefined}
          <Tag tone="neutral" icon={source === "server" ? "card.deck" : "dice.coin"} label={{ key: source === "server" ? "game.coin.source.server" : "game.coin.source.physical" }} />
        {/if}
        {#if called !== undefined}
          <Text msg={{ key: "game.coin.called", params: { side: messages.resolve({ key: SIDE_KEYS[called] }) } }} role="callout" tone="secondary" />
        {/if}
        {#if correct === true}
          <Tag tone="success" icon="ui.check" label={{ key: "game.coin.correct" }} />
        {:else if correct === false}
          <Tag tone="danger" icon="ui.close" label={{ key: "game.coin.wrong" }} />
        {/if}
      {:else if flipping}
        <Text msg={{ key: "game.coin.flipping" }} role="bodyStrong" />
      {/if}
    </div>
  </div>

  {#if result === null && !flipping}
    <div class="actions">
      {#if onFlip !== undefined}
        <Button label={{ key: "game.coin.flip" }} size="lg" {disabled} {disabledReason} onPress={onFlip} />
      {/if}
      {#if onEnter !== undefined && !entering}
        <Button label={{ key: "game.coin.enter" }} variant="secondary" size="lg" {disabled} {disabledReason} onPress={() => (entering = true)} />
      {/if}
    </div>
    {#if entering && onEnter !== undefined}
      <div class="actions" role="group" aria-label={messages.resolve({ key: "game.coin.entryLegend" })}>
        {#each COIN_SIDES as side (side)}
          <Button
            label={{ key: SIDE_KEYS[side] }}
            variant="secondary"
            size="lg"
            onPress={() => {
              onEnter(side);
              entering = false;
            }}
          />
        {/each}
      </div>
    {/if}
  {/if}
</section>

<style>
  .coin {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .stage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-400);
  }

  .disc {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 5rem;
    block-size: 5rem;
    border: var(--wp-border-frame-card) solid var(--wp-sys-card-frame);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-card-time-bonus-field);
    color: var(--wp-sys-card-time-bonus-ink);
  }

  .disc[data-side="tails"] {
    background: var(--wp-sys-card-curse-field);
    color: var(--wp-sys-card-curse-ink);
  }

  .disc[data-state="flipping"] {
    border-style: dashed;
    animation: flip var(--wp-motion-duration-deliberate) linear infinite;
  }

  @keyframes flip {
    from {
      transform: rotateY(0deg);
    }

    to {
      transform: rotateY(360deg);
    }
  }

  .inner {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
  }

  .result {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
    min-inline-size: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
