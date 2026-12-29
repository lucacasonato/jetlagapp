<!--
  The strip under the role banner that shows what wants attention (04 §5.9.10):
  the pending question first, then curses (the one that blocks first), the Move
  timer, a freeze and the time traps. Each item is a button with a short text
  and a timer chip; pressing it opens the card or the curse (`onSelect`). More
  than `maxVisible` items collapse into "+2", which opens a sheet with all of
  them. An item whose timer is urgent, critical or overdue gets a danger
  outline, and an answer that is not delivered says so. With nothing to show the
  strip is not drawn.

  It draws what it is given: the controller passes a seeker's items to
  seekers, so nothing hider-only can show here.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { requireClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import { countdownView, countsUpByDefault, defaultThresholds } from "../time/countdown.ts";
  import TimerChip from "../time/TimerChip.svelte";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import type { ActiveItem } from "./questions.ts";

  interface Props {
    items: readonly ActiveItem[];
    maxVisible?: number;
    onSelect?: ((id: string) => void) | undefined;
    /** A fixed server time, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  const { items, maxVisible = 2, onSelect, now: fixedNow }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();

  // The question first, then blocking curses, then the rest in the order given.
  const ordered = $derived(
    [...items].sort((a, b) => rank(a) - rank(b)),
  );
  function rank(item: ActiveItem): number {
    if (item.kind === "question" || item.kind === "noQuestion") return 0;
    return item.blocking === true || item.kind === "correction" ? 1 : 2;
  }
  const visible = $derived(ordered.slice(0, maxVisible));
  const hidden = $derived(ordered.length - visible.length);
  let open = $state(false);

  const ICONS: Partial<Record<ActiveItem["kind"], IconName>> = {
    curse: "card.curse",
    move: "time.clock",
    freeze: "time.pause",
    timeTraps: "time.hourglass",
    correction: "game.flag",
  };

  function urgent(item: ActiveItem): boolean {
    const timer = item.timer;
    if (timer === undefined) return false;
    const view = countdownView({
      now: fixedNow ?? clock.now(),
      deadline: timer.deadline,
      startedAt: timer.startedAt,
      pausedAt: timer.pausedAt,
      remainingAtPause: timer.remainingAtPause,
      thresholds: defaultThresholds(timer.kind),
      overdueBehaviour: countsUpByDefault(timer.kind) ? "countUp" : "stop",
    });
    return view.state === "urgent" || view.state === "critical" || view.state === "overdue";
  }

  function nameOf(item: ActiveItem) {
    if (item.kind === "timeTraps") {
      return { key: "ask.strip.timeTraps", params: { count: item.count ?? 0 } };
    }
    return item.label;
  }

  const TIMER_LABELS = {
    question: "ask.strip.timerQuestion",
    noQuestion: "ask.strip.timerQuestion",
    curse: "ask.strip.timerCurse",
    move: "ask.strip.timerMove",
    freeze: "ask.strip.timerFreeze",
    timeTraps: "ask.strip.timerCurse",
    correction: "ask.strip.timerCurse",
  } as const;
</script>

{#snippet entry(item: ActiveItem)}
  <li class="item" data-kind={item.kind} data-urgent={urgent(item) || undefined} data-undelivered={item.notDelivered || undefined}>
    {#if item.kind === "noQuestion"}
      <span class="body quiet">
        <Icon name="category.matching" size="md" />
        <Text msg={item.label} role="callout" tone="inherit" />
      </span>
    {:else}
      <Pressable onPress={onSelect === undefined ? undefined : () => onSelect(item.id)} radius="md">
        <span class="body">
          {#if item.category !== undefined}
            <QuestionCategoryIcon category={item.category} size="sm" />
          {:else if ICONS[item.kind] !== undefined}
            <Icon name={ICONS[item.kind]!} size="md" />
          {/if}
          <Text msg={nameOf(item)} role="callout" tone="inherit" maxLines={1} />
          {#if item.blocking === true}
            <span class="tag"><Text msg={{ key: "ask.strip.blocking" }} role="caption" tone="inherit" /></span>
          {/if}
          {#if item.untilCleared === true}
            <span class="tag"><Text msg={{ key: "ask.strip.untilCleared" }} role="caption" tone="inherit" /></span>
          {/if}
          {#if item.notDelivered === true}
            <span class="tag undelivered"><Text msg={{ key: "ask.strip.notDelivered" }} role="caption" tone="inherit" /></span>
          {/if}
        </span>
      </Pressable>
      {#if item.timer !== undefined}
        <TimerChip
          kind={item.timer.kind}
          label={{ key: TIMER_LABELS[item.kind] }}
          deadline={item.timer.deadline}
          startedAt={item.timer.startedAt}
          basis={item.timer.basis}
          pausedAt={item.timer.pausedAt}
          pausedReason={item.timer.pausedReason}
          remainingAtPause={item.timer.remainingAtPause}
          now={fixedNow}
        />
      {/if}
    {/if}
  </li>
{/snippet}

{#if ordered.length > 0}
  <section class="strip" aria-label={messages.resolve({ key: "ask.strip.label" })} data-count={ordered.length}>
    <ul class="items">
      {#each visible as item (item.id)}
        {@render entry(item)}
      {/each}
      {#if hidden > 0}
        <li class="more">
          <Pressable onPress={() => (open = true)} label={{ key: "ask.strip.more", params: { count: hidden } }} radius="pill">
            <span class="body" aria-hidden="true">
              <Text msg={{ key: "ask.strip.moreShort", params: { count: hidden } }} role="label" tone="inherit" numeric />
            </span>
          </Pressable>
        </li>
      {/if}
    </ul>
  </section>
  {#if hidden > 0}
    <Sheet bind:open title={{ key: "ask.strip.sheetTitle" }} size="medium">
      <ul class="items sheet">
        {#each ordered as item (item.id)}
          {@render entry(item)}
        {/each}
      </ul>
    </Sheet>
  {/if}
{/if}

<style>
  .strip {
    box-sizing: border-box;
    padding: var(--wp-space-100) var(--wp-space-300);
    background: var(--wp-sys-surface-sunken);
    border-block-end: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
  }

  .items {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .items.sheet {
    flex-direction: column;
    align-items: stretch;
  }

  .item {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    padding-inline: var(--wp-space-100) var(--wp-space-200);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .item[data-urgent] {
    border: var(--wp-border-frame-card) solid var(--wp-sys-status-danger-fg);
  }

  .item[data-undelivered] {
    border: var(--wp-border-frame-card) solid var(--wp-sys-status-pending-urgent-outline);
  }

  .body {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-100);
    text-align: start;
  }

  .quiet {
    color: var(--wp-sys-text-secondary);
  }

  .tag {
    flex: none;
    white-space: nowrap;
    padding: 0 var(--wp-space-100);
    border: var(--wp-border-frame-chip) solid currentColor;
    border-radius: var(--wp-radius-xs);
  }

  .undelivered {
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
  }

  .more {
    display: inline-flex;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
  }
</style>
