<!--
  An active curse (04 §5.9.8). It tracks a cast curse from the cast to the
  clear: the effect for this size and units, how the cost was paid, the
  condition to clear it, its timers and counters, a penalty if one is due, and
  the actions the viewer has (the screen picks them: seekers mark cleared or
  report, the hider confirms, disputes or undoes).

  Variants: `full` (everything), `feed` (name, effect, timers, state) and
  `compact` (one line for the active strip). Seekers see the danger-tinted
  card; the hider sees the same card marked "You cast this". The state is a
  word and a glyph. A blocking curse also says what it blocks. Texts come from
  the content catalogs; timers render the server's deadline state.

  Privacy: the cards that paid the cost are only for the hider's side and
  arrive in `cost.discardedCards`. A seeker's version has the count.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import HiderCard from "../cards/HiderCard.svelte";
  import Tag from "../display/Tag.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { buttonVariant } from "../internal/actions.ts";
  import ChecklistItem from "../inputs/ChecklistItem.svelte";
  import type { MsgRef, TextContent } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import TimerChip from "../time/TimerChip.svelte";
  import {
    type CardAction,
    type CostRecord,
    type CurseCondition,
    type CurseCounter,
    type CursePenalty,
    type CurseState,
    type CurseTimer,
    type CurseVariant,
    type EvidenceView,
    isEnded,
    STATE_ICONS,
    STATE_KEYS,
  } from "./curses.ts";

  interface Props {
    name: TextContent;
    /** The effect for this size and these units, from the content catalog. */
    text: TextContent;
    clarification?: TextContent | undefined;
    state: CurseState;
    variant?: CurseVariant;
    viewer: "hider" | "seeker";
    blocks?: readonly ("questions" | "transit")[] | undefined;
    castBy?: TextContent | undefined;
    castAt?: Temporal.Instant | undefined;
    cost?: CostRecord | undefined;
    /** The condition to clear it, and any condition the map decided. */
    conditions?: readonly CurseCondition[] | undefined;
    /** Evidence sent to clear it. */
    clearEvidence?: readonly EvidenceView[] | undefined;
    timers?: readonly CurseTimer[] | undefined;
    counters?: readonly CurseCounter[] | undefined;
    penalty?: CursePenalty | undefined;
    actions?: readonly CardAction[] | undefined;
    /** Opens the detail. For the compact and feed variants. */
    onPress?: (() => void) | undefined;
    /** `false`: no frame, for a card that sits in a sheet or a panel. */
    framed?: boolean;
    /** `false`: no state chip (a preview says what it is in words). */
    showState?: boolean;
  }

  const {
    name,
    text,
    clarification,
    state,
    variant = "full",
    viewer,
    blocks = [],
    castBy,
    castAt,
    cost,
    conditions = [],
    clearEvidence = [],
    timers = [],
    counters = [],
    penalty,
    actions = [],
    onPress,
    framed = true,
    showState = true,
  }: Props = $props();

  const messages = getMessagesContext();
  const ended = $derived(isEnded(state));
  const blocking = $derived(state === "activeBlocking" && blocks.length > 0);
  const blocksWhat = $derived(
    blocks.length === 2 ? "both" : (blocks[0] ?? "questions"),
  );
  const first = $derived(timers[0]);
  const shownTimers = $derived(ended ? [] : timers);
  const label = $derived<MsgRef>({
    key: "game.curse.label",
    params: { name: messages.resolve(name), state: messages.resolve({ key: STATE_KEYS[state] }) },
  });
  const ids = $props.id();
  // One chip says the state. Blocking is the one that asks for attention; a
  // pending or a running curse is neutral (04 §5.9.8).
  const tone = $derived(
    state === "cleared" || state === "autoCleared"
      ? "success"
      : state === "penaltyAwarded" || state === "castQueued" || blocking
      ? "warning"
      : "neutral",
  );
</script>

{#snippet stateTag()}
  <Tag {tone} icon={STATE_ICONS[state]} label={{ key: STATE_KEYS[state] }} />
{/snippet}

{#snippet pictures(list: readonly EvidenceView[])}
  <ul class="pictures">
    {#each list as item (item.id)}
      <li class="picture">
        {#if item.src !== undefined && item.kind !== "text" && item.kind !== "number"}
          <img class="image" src={item.src} alt={messages.resolve(item.alt)} />
        {:else}
          <span class="note"><Icon name={item.kind === "video" ? "evidence.video" : item.kind === "photo" ? "feed.image" : "evidence.note"} size="md" label={item.alt} /></span>
        {/if}
        {#if item.caption !== undefined}
          <Text msg={item.caption} role="caption" tone="secondary" />
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#if variant === "compact"}
  {#snippet title()}
    <Icon name={STATE_ICONS[state]} size="md" />
    <Text msg={name} role="bodyStrong" maxLines={1} />
  {/snippet}
  <article class="curse compact" data-state={state} data-viewer={viewer} data-blocking={blocking || undefined} aria-label={messages.resolve(label)}>
    <span class="row">
      {#if onPress !== undefined}
        <Pressable {label} {onPress} radius="md"><span class="title">{@render title()}</span></Pressable>
      {:else}
        <span class="title">{@render title()}</span>
      {/if}
      {#if !ended && first !== undefined}
        <TimerChip
          kind={first.kind}
          label={first.label}
          deadline={first.deadline}
          startedAt={first.startedAt}
          remainingAtPause={first.remainingAtPause}
          pausedAt={first.pausedAt}
          pausedReason={first.pausedReason}
        />
      {:else if !ended}
        <Text msg={{ key: "game.curse.untilCleared" }} role="caption" tone="secondary" />
      {:else}
        <Text msg={{ key: STATE_KEYS[state] }} role="caption" tone="secondary" />
      {/if}
    </span>
  </article>
{:else}
  <article class="curse" data-variant={variant} data-state={state} data-viewer={viewer} data-blocking={blocking || undefined} data-framed={framed || undefined} aria-labelledby={`${ids}-name`}>
    <header class="head">
      <Icon name="card.curse" size="lg" />
      <div class="titles">
        <Heading level={3} msg={name} id={`${ids}-name`} />
        {#if castBy !== undefined && castAt !== undefined}
          <Text msg={{ key: "game.curse.castBy", params: { by: messages.resolve(castBy), at: castAt } }} role="caption" tone="secondary" />
        {/if}
      </div>
      <span class="tags">
        {#if showState}
          {@render stateTag()}
        {/if}
        {#if viewer === "hider" && showState}
          <Tag tone="neutral" icon="game.eye" label={{ key: "game.curse.youCast" }} />
        {/if}
      </span>
    </header>

    <div class="effect">
      {#if blocking}
        <Text msg={{ key: "game.curse.blocks", params: { what: blocksWhat } }} role="bodyStrong" />
      {/if}
      <Text msg={text} role="body" />
      {#if variant === "full" && clarification !== undefined}
        <Text msg={{ key: "game.curse.clarification" }} role="label" tone="secondary" />
        <Text msg={clarification} role="callout" tone="secondary" />
      {/if}
    </div>

    {#if variant === "full" && cost !== undefined}
      <section class="cost" aria-label={messages.resolve({ key: "game.curse.costTitle" })}>
        <Text msg={{ key: "game.curse.costTitle" }} role="label" tone="secondary" />
        {#if cost.discardedCards !== undefined && cost.discardedCards.length > 0}
          <ul class="discards">
            {#each cost.discardedCards as card (card.id)}
              <li><HiderCard {card} density="thumb" state="discarded" /></li>
            {/each}
          </ul>
        {:else if cost.discardedCount !== undefined && cost.discardedCount > 0}
          <Text msg={{ key: "game.curse.cost.discarded", params: { count: cost.discardedCount } }} role="body" numeric />
        {/if}
        {#if cost.dice !== undefined}
          <Text
            msg={{ key: cost.dice.source === "server" ? "game.curse.cost.diceServer" : "game.curse.cost.dicePhysical", params: { face: cost.dice.face } }}
            role="body"
            numeric
          />
        {/if}
        {#if cost.record !== undefined}
          <Text msg={cost.record} role="body" />
        {/if}
        {#if cost.evidence !== undefined && cost.evidence.length > 0}
          {@render pictures(cost.evidence)}
        {/if}
      </section>
    {/if}

    {#if variant === "full" && conditions.length > 0}
      <section class="conditions" aria-label={messages.resolve({ key: "game.curse.clear" })}>
        <Text msg={{ key: "game.curse.clear" }} role="label" tone="secondary" />
        <ul class="list">
          {#each conditions as condition (condition.id)}
            <li>
              <ChecklistItem
                label={condition.label}
                status={condition.status}
                computed={condition.computed}
                needsEvidence={condition.needsEvidence === true && clearEvidence.length === 0}
              />
            </li>
          {/each}
        </ul>
        {#if clearEvidence.length > 0}
          {@render pictures(clearEvidence)}
        {/if}
      </section>
    {/if}

    {#if shownTimers.length > 0}
      <ul class="timers" aria-label={messages.resolve({ key: "game.curse.timers" })}>
        {#each shownTimers as timer (timer.id)}
          <li>
            <Countdown
              kind={timer.kind}
              label={timer.label}
              deadline={timer.deadline}
              startedAt={timer.startedAt}
              remainingAtPause={timer.remainingAtPause}
              pausedAt={timer.pausedAt}
              pausedReason={timer.pausedReason}
              size="s"
            />
          </li>
        {/each}
      </ul>
    {:else if !ended && variant === "full" && counters.length === 0 && conditions.length === 0}
      <Text msg={{ key: "game.curse.untilCleared" }} role="callout" tone="secondary" />
    {/if}

    {#if counters.length > 0}
      <ul class="counters">
        {#each counters as counter (counter.id)}
          <li class="counter">
            <Text msg={{ key: "game.curse.counter", params: { label: messages.resolve(counter.label), done: counter.done, total: counter.total } }} role="callout" numeric />
            <span class="pips" aria-hidden="true">
              {#each Array.from({ length: counter.total }, (_, index) => index) as index (index)}
                <span class="pip" data-done={index < counter.done || undefined}></span>
              {/each}
            </span>
          </li>
        {/each}
      </ul>
    {/if}

    {#if penalty !== undefined && variant === "full"}
      <div class="penalty" data-awarded={penalty.awarded || undefined}>
        <Icon name="ui.warning" size="md" />
        <Text
          msg={{ key: penalty.awarded ? "game.curse.penalty.awarded" : "game.curse.penalty.possible", params: { label: messages.resolve(penalty.label), award: penalty.award } }}
          role="callout"
        />
      </div>
    {/if}

    {#if actions.length > 0 && !ended}
      <div class="actions">
        {#each actions as action (action.id)}
          <Button
            label={action.label}
            variant={buttonVariant(action.variant, "secondary")}
            disabled={action.disabled ?? false}
            disabledReason={action.disabledReason}
            onPress={action.onPress}
          />
        {/each}
      </div>
    {/if}

    {#if onPress !== undefined && variant === "feed"}
      <Button label={{ key: "game.curse.open" }} variant="tertiary" onPress={onPress} />
    {/if}
  </article>
{/if}

<style>
  .curse {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-400);
    border: var(--wp-border-frame-card) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-card);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .curse[data-blocking] {
    border-color: var(--wp-sys-status-warning-fg);
  }

  .curse[data-state="castQueued"] {
    border-style: dashed;
  }

  /* In a sheet or a panel the sheet is the frame. */
  .curse:not([data-framed]):not(.compact) {
    padding: 0;
    border: 0;
    background: transparent;
  }

  .curse[data-state="cleared"],
  .curse[data-state="autoCleared"],
  .curse[data-state="expired"],
  .curse[data-state="cancelled"],
  .curse[data-state="penaltyAwarded"] {
    border-style: dotted;
  }

  .curse.compact {
    padding: var(--wp-space-100) var(--wp-space-200);
    border-width: var(--wp-border-frame-chip);
    border-radius: var(--wp-radius-md);
  }

  .title {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--wp-space-200) var(--wp-space-300);
  }

  .titles {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 8rem;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .effect,
  .cost,
  .conditions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .list,
  .timers,
  .counters,
  .discards,
  .pictures {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .list,
  .timers {
    flex-direction: column;
    flex-wrap: nowrap;
  }

  .discards li {
    inline-size: 3rem;
  }

  .image {
    inline-size: 5rem;
    block-size: 5rem;
    object-fit: cover;
    border-radius: var(--wp-radius-sm);
  }

  .note {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: 5rem;
    block-size: 5rem;
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-sunken);
  }

  .picture {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
  }

  .counter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .pips {
    display: inline-flex;
    gap: var(--wp-space-100);
  }

  .pip {
    inline-size: 0.75rem;
    block-size: 0.75rem;
    border: var(--wp-border-frame-chip) solid currentColor;
    border-radius: var(--wp-radius-pill);
  }

  .pip[data-done] {
    background: currentColor;
  }

  .penalty {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) dashed var(--wp-sys-status-warning-fg);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-warning-container);
  }

  .penalty[data-awarded] {
    border-style: solid;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
