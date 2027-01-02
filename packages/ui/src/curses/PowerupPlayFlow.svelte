<!--
  Playing a powerup (04 §5.6): a sheet with the card, what it will do, the
  choices it needs, and a confirmation.
  - Veto and Randomize answer the pending question named in `target`.
  - Draw and expand powerups confirm; "Discard 2, Draw 3" first asks which
    cards to discard.
  - Duplicate asks which card to copy.
  - Time Trap asks for a station (the `placement` slot) and is placed by hold,
    because the station is public from then on.
  - Move discards the hand and tells the seekers where the hider was, so it is
    confirmed by hold, with the window and what freezes spelled out. Once the
    play is accepted the sheet shows the Move window as a timer: the seekers
    are frozen and the hider's clock waits until it ends.

  The sheet only collects the choices and reports them (`onPlay`). Whether the
  play is legal is the server's call.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import CardSelectGrid from "../cards/CardSelectGrid.svelte";
  import HiderCard from "../cards/HiderCard.svelte";
  import type { CardView } from "../cards/cards.ts";
  import { constraintStatus } from "../cards/cards.ts";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import Banner from "../feedback/Banner.svelte";
  import FlowStepper from "../flow/FlowStepper.svelte";
  import type { FlowStep } from "../flow/flow.ts";
  import Text from "../foundations/Text.svelte";
  import { type SizeName, sizeName } from "../game/game.ts";
  import type { TextContent } from "../msg.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import Countdown from "../time/Countdown.svelte";
  import {
    CONFIRM_KEYS,
    type MoveWindowView,
    needsChoice,
    type PowerupChoice,
    type PowerupEffect,
    TITLE_KEYS,
  } from "./powerup.ts";

  interface Props {
    open?: boolean;
    /** The powerup being played. */
    card: CardView;
    effect: PowerupEffect;
    /** The rest of the hand. */
    hand: readonly CardView[];
    /** For Veto and Randomize: the question it applies to. */
    target?: TextContent | undefined;
    /** The choice a powerup asks for. */
    choice?: PowerupChoice | undefined;
    /** Cards chosen to discard, or the one card to copy. */
    chosen?: readonly string[];
    /** Move: how long the window is, from the catalog. */
    moveWindow?: Temporal.Duration | undefined;
    /** Move, once accepted. */
    moving?: MoveWindowView | undefined;
    /** Time Trap: where to put it. */
    placement?: Snippet | undefined;
    placementValid?: boolean;
    step?: number;
    size?: SizeName | undefined;
    playing?: boolean;
    offline?: boolean;
    onPlay: (chosen: readonly string[]) => void;
    onCancel?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    card,
    effect,
    hand,
    target,
    choice,
    chosen = $bindable([]),
    moveWindow,
    moving,
    placement,
    placementValid = true,
    step = $bindable(0),
    size,
    playing = false,
    offline = false,
    onPlay,
    onCancel,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const current = $derived<SizeName>(size ?? (game === undefined ? "medium" : sizeName(game.size)));
  const choose = $derived(needsChoice(effect));
  const steps = $derived<readonly FlowStep[]>(
    choose
      ? [
        { id: "choose", title: { key: effect === "timeTrap" ? "game.powerup.step.place" : effect === "duplicate" ? "game.powerup.step.copy" : "game.powerup.step.discard" } },
        { id: "confirm", title: { key: "game.powerup.step.confirm" } },
      ]
      : [{ id: "confirm", title: { key: "game.powerup.step.confirm" } }],
  );
  const id = $derived(steps[Math.min(Math.max(step, 0), steps.length - 1)]?.id ?? "confirm");
  const status = $derived(
    choice === undefined ? undefined : constraintStatus(choice.cards, chosen, choice.constraint, current),
  );
  const chooseReason = $derived.by<TextContent | undefined>(() => {
    if (effect === "timeTrap") return placementValid ? undefined : { key: "game.powerup.invalid.place" };
    if (status === undefined || status.satisfied) return undefined;
    return { key: effect === "duplicate" ? "game.powerup.invalid.copy" : "game.powerup.invalid.discard" };
  });
  const copied = $derived(effect === "duplicate" ? hand.find((other) => other.id === chosen[0]) : undefined);
  // The card's own text says what it does. This adds only what the flow knows.
  const explain = $derived<TextContent | undefined>(
    effect === "move"
      ? { key: "game.powerup.explain.move", params: { count: hand.length, window: moveWindow ?? Temporal.Duration.from({ minutes: 0 }) } }
      : effect === "timeTrap"
      ? { key: "game.powerup.explain.timeTrap" }
      : effect === "duplicate" && copied !== undefined
      ? { key: "game.powerup.explain.duplicateOf", params: { name: messages.resolve(copied.name) } }
      : undefined,
  );
  const reason = $derived<TextContent | undefined>(offline ? { key: "game.powerup.offline" } : undefined);
</script>

<Sheet bind:open title={{ key: TITLE_KEYS[effect] }} size="large" onDismiss={onCancel}>
  <div class="flow">
    {#if moving !== undefined}
      <section class="moving" aria-label={messages.resolve({ key: "game.powerup.moving.label" })}>
        <Text msg={{ key: "game.powerup.moving.title" }} role="title3" as="h2" />
        <Countdown
          kind={moving.timer.kind}
          label={moving.timer.label}
          deadline={moving.timer.deadline}
          startedAt={moving.timer.startedAt}
          remainingAtPause={moving.timer.remainingAtPause}
          pausedAt={moving.timer.pausedAt}
          pausedReason={moving.timer.pausedReason}
          size="l"
        />
        <Banner tone="info" title={{ key: "game.powerup.moving.frozen" }} body={{ key: "game.powerup.moving.clock" }} />
        <Button label={{ key: "game.powerup.moving.close" }} variant="secondary" onPress={() => (open = false)} />
      </section>
    {:else}
      {#if steps.length > 1}
        <FlowStepper {steps} current={step} onBack={step > 0 ? () => (step -= 1) : undefined} level={2} backSlot={false} />
      {/if}

      {#if id === "choose"}
        {#if effect === "timeTrap"}
          {@render placement?.()}
        {:else if choice !== undefined}
          <CardSelectGrid
            cards={choice.cards}
            constraint={choice.constraint}
            bind:selected={chosen}
            size={current}
            ineligible={choice.ineligible}
            discardMe={choice.discardMe}
          />
        {/if}
        <Button
          label={sessionRef("next")}
          size="lg"
          fullWidth
          disabled={chooseReason !== undefined}
          disabledReason={chooseReason}
          onPress={() => (step += 1)}
        />
      {:else}
        <div class="card"><HiderCard {card} size={current} density="hand" state="playing" /></div>
        {#if target !== undefined}
          <Text msg={{ key: "game.powerup.target", params: { question: messages.resolve(target) } }} role="bodyStrong" />
        {/if}
        <Text msg={card.text} role="body" tone="secondary" />
        {#if explain !== undefined}
          <Text msg={explain} role="body" />
        {/if}
        {#if effect === "discardDraw" && chosen.length > 0}
          <Text msg={{ key: "game.powerup.discarding", params: { count: chosen.length } }} role="callout" tone="secondary" numeric />
        {/if}
        {#if effect === "move"}
          <Banner tone="warning" title={{ key: "game.powerup.move.title" }} body={{ key: "game.powerup.move.body" }} />
        {/if}
        {#if offline}
          <Banner tone="warning" title={{ key: "game.powerup.offlineTitle" }} body={{ key: "game.powerup.offline" }} />
        {/if}
        {#if effect === "move" || effect === "timeTrap"}
          <HoldToConfirm
            label={{ key: CONFIRM_KEYS[effect] }}
            size="lg"
            fullWidth
            disabled={playing || offline}
            disabledReason={reason}
            onConfirm={() => onPlay(chosen)}
          />
        {:else}
          <Button
            label={{ key: CONFIRM_KEYS[effect] }}
            size="lg"
            fullWidth
            loading={playing}
            disabled={offline}
            disabledReason={reason}
            onPress={() => onPlay(chosen)}
          />
        {/if}
      {/if}
      <Button label={{ key: "game.powerup.cancel" }} variant="tertiary" onPress={() => { open = false; onCancel?.(); }} />
    {/if}
  </div>
</Sheet>

<style>
  .flow {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
  }

  .card {
    display: flex;
    justify-content: center;
    padding-block-start: var(--wp-space-200);
  }

  .moving {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }
</style>
