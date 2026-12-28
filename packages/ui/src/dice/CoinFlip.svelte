<!--
  A coin that shows a result (04 §5.6, Curse of the Oracle). Like the
  `DiceRoller` it flips nothing: the result is what the server says, or the
  side a player saw on a physical coin and typed in. `called` is the side the
  seekers predicted: when both are known, the card says whether the call was
  right, in words as well as by mark. Heads and tails are told apart by the
  word and a struck emblem of a different shape (sun, moon), never by colour.

  While it waits, the coin is tossed and spins end over end (`CoinMotion`).
  When the result arrives it falls, slows onto that side, lands, bounces and
  wobbles flat; only then do the side and the announcement appear. With
  reduced motion it does not move: the result side fades in.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../actions/Button.svelte";
  import Tag from "../display/Tag.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Text from "../foundations/Text.svelte";
  import { reducedMotion } from "../internal/motion.ts";
  import type { TextContent } from "../msg.ts";
  import Coin3D from "./Coin3D.svelte";
  import { COIN_SIDES, type CoinSide, type RollSource } from "./dice.ts";
  import { runFrames } from "./frames.ts";
  import { CoinMotion, type CoinPose, sideAngle } from "./motion.ts";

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
  const theme = getThemeContext();
  const still = reducedMotion(theme.motion);
  const SIDE_KEYS = { heads: "game.coin.heads", tails: "game.coin.tails" } as const;
  let entering = $state(false);
  const ids = $props.id();

  const initial = untrack(() => result);
  const restPose = (side: CoinSide | null): CoinPose => ({
    flip: sideAngle(side ?? "heads"),
    tilt: 0,
    lift: 0,
    spin: 0,
    legible: 1,
  });
  let motion = new CoinMotion(initial ?? "heads");
  let pose = $state<CoinPose>(restPose(initial));
  let shown = $state<CoinSide | null>(initial);
  let target: CoinSide | null = initial;
  let tossed = false;
  let clock = 0;
  let stop: (() => void) | undefined;
  // A tick when the result lands, with the motion or without it.
  const haptics = useHaptics();

  function loop(): void {
    if (stop !== undefined) return;
    const base = clock;
    stop = runFrames((t) => {
      clock = base + t;
      pose = motion.at(clock);
      if (!motion.done) return true;
      if (target !== null) haptics.selection();
      shown = target;
      tossed = false;
      stop = undefined;
      return false;
    });
  }

  function rest(side: CoinSide | null): void {
    stop?.();
    if (side !== null && side !== shown) haptics.selection();
    stop = undefined;
    motion = new CoinMotion(side ?? "heads");
    pose = restPose(side);
    target = side;
    shown = side;
    tossed = false;
  }

  $effect(() => {
    const side = result;
    const waiting = flipping;
    untrack(() => {
      if (still) {
        rest(side);
        return;
      }
      if (side === null) {
        if (!waiting) {
          if (target !== null || tossed) rest(null);
          return;
        }
        if (tossed) return;
        if (target !== null) rest(null);
        tossed = true;
        motion.toss();
        loop();
        return;
      }
      if (side === target) return;
      target = side;
      shown = null;
      motion.settle(side);
      loop();
    });
  });

  $effect(() => () => stop?.());

  const moving = $derived(shown === null && (flipping || result !== null));
  const phase = $derived(shown !== null ? "result" : moving ? "flipping" : "idle");
  const correct = $derived(shown !== null && called !== undefined ? shown === called : undefined);
  const name = $derived(
    messages.resolve(
      shown === null
        ? { key: moving ? "game.coin.labelFlipping" : "game.coin.labelIdle", params: { label: messages.resolve(label) } }
        : { key: "game.coin.labelResult", params: { label: messages.resolve(label), side: messages.resolve({ key: SIDE_KEYS[shown] }) } },
    ),
  );
</script>

<section class="coin" aria-labelledby={`${ids}-name`} data-state={phase}>
  <Text msg={label} role="callout" tone="secondary" id={`${ids}-name`} />

  <div class="tray">
    <span class="disc" role="img" aria-label={name} aria-busy={moving} data-state={phase} data-side={shown ?? undefined} data-still={still || undefined}>
      {#key shown}
        <span class="pose">
          <Coin3D {pose} />
        </span>
      {/key}
    </span>
  </div>

  <div class="result" role="status">
    {#if shown !== null}
      <span class="line">
        <Text msg={{ key: SIDE_KEYS[shown] }} role="title1" />
        {#if source !== undefined}
          <Tag tone="neutral" icon={source === "server" ? "card.deck" : "dice.coin"} label={{ key: source === "server" ? "game.coin.source.server" : "game.coin.source.physical" }} />
        {/if}
      </span>
      {#if called !== undefined}
        <span class="line">
          <Text msg={{ key: "game.coin.called", params: { side: messages.resolve({ key: SIDE_KEYS[called] }) } }} role="callout" tone="secondary" />
          {#if correct === true}
            <Tag tone="success" icon="ui.check" label={{ key: "game.coin.correct" }} />
          {:else if correct === false}
            <Tag tone="danger" icon="ui.close" label={{ key: "game.coin.wrong" }} />
          {/if}
        </span>
      {/if}
    {:else if moving}
      <Text msg={{ key: "game.coin.flipping" }} role="callout" tone="secondary" />
    {/if}
  </div>

  {#if result === null && !flipping}
    {#if !entering}
      <div class="actions">
        {#if onFlip !== undefined}
          <Button label={{ key: "game.coin.flip" }} size="lg" fullWidth {disabled} {disabledReason} onPress={onFlip} />
        {/if}
        {#if onEnter !== undefined}
          <Button label={{ key: "game.coin.enter" }} variant="secondary" size="lg" fullWidth {disabled} {disabledReason} onPress={() => (entering = true)} />
        {/if}
      </div>
    {:else if onEnter !== undefined}
      <div class="entry" role="group" aria-labelledby={`${ids}-entry`}>
        <Text msg={{ key: "game.coin.entryLegend" }} role="bodyStrong" id={`${ids}-entry`} />
        <div class="actions sides">
          {#each COIN_SIDES as side (side)}
            <Button
              label={{ key: SIDE_KEYS[side] }}
              icon={side === "heads" ? "dice.heads" : "dice.tails"}
              variant="secondary"
              size="lg"
              fullWidth
              onPress={() => {
                onEnter(side);
                entering = false;
              }}
            />
          {/each}
        </div>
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
    container-type: inline-size;
  }

  .tray {
    --coin: 6rem;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    block-size: calc(var(--coin) * 2);
    border-radius: var(--wp-radius-lg);
    background: radial-gradient(
      ellipse 75% 95% at 50% 35%,
      var(--wp-sys-dice-tray-light),
      var(--wp-sys-dice-tray)
    );
    box-shadow: inset 0 2px 6px color-mix(in srgb, var(--wp-sys-dice-shade) 55%, transparent);
  }

  .disc {
    display: block;
  }

  .disc[data-still] .pose {
    animation: appear var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  .coin[data-state="idle"] .result {
    display: none;
  }

  .result {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
    text-align: center;
  }

  .line {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200) var(--wp-space-300);
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--wp-space-200);
  }

  .actions.sides {
    grid-template-columns: 1fr 1fr;
  }

  @container (min-width: 30rem) {
    .actions {
      grid-template-columns: 1fr 1fr;
    }
  }

  .entry {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }
</style>
