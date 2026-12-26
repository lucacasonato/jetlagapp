<!--
  The questions of this run, newest first (03 §6.5): the question, when it was
  asked, and how it stands: the answer as a chip, the time left while it
  waits, or how it ended. A row opens the question. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Chip,
    EmptyState,
    formatRelativeTime,
    getMessagesContext,
    Icon,
    Pressable,
    QuestionCategoryIcon,
    Tag,
    Text,
    TimerChip,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { HistoryItem, QuestionCategory } from "./questions.ts";
  import { sentenceOf } from "./sentence.ts";

  interface Props {
    items: readonly HistoryItem[];
    now: Temporal.Instant;
    filter: QuestionCategory | undefined;
    onFilter: (category: QuestionCategory | undefined) => void;
    onOpen: (id: string) => void;
  }

  const { items, now, filter, onFilter, onOpen }: Props = $props();

  const messages = getMessagesContext();
  const categories = $derived(
    [...new Set(items.map((item) => item.question.category))],
  );
  const shown = $derived(
    filter === undefined
      ? items
      : items.filter((item) => item.question.category === filter),
  );

  const asked = (item: HistoryItem) =>
    item.askedAt === undefined
      ? undefined
      : ref("game.questions.history.asked", {
        time: item.askedAt,
        ago: formatRelativeTime(messages.formatContext, item.askedAt, now),
      });
</script>

<section class="history" aria-label={messages.resolve(ref("ask.history.label"))}>
  {#if items.length === 0}
    <EmptyState
      title={ref("ask.history.emptyTitle")}
      body={ref("ask.history.emptyBody")}
      icon="category.matching"
    />
  {:else}
    {#if categories.length > 1}
      <div class="filters" role="group" aria-label={messages.resolve(ref("ask.history.filter"))}>
        <Chip
          label={ref("ask.history.all", { count: items.length })}
          selected={filter === undefined}
          onPress={() => onFilter(undefined)}
        />
        {#each categories as category (category)}
          <Chip
            label={ref("ask.history.category", {
              name: messages.resolve({ key: `question.category.${category}.name` }),
              count: items.filter((item) => item.question.category === category).length,
            })}
            selected={filter === category}
            onPress={() => onFilter(category)}
          />
        {/each}
      </div>
    {/if}
    <ol class="list">
      {#each shown as item (item.id)}
        <li
          class="row"
          data-testid="history-row"
          data-category={item.question.category}
          data-state={item.state}
        >
          <Pressable
            onPress={() => onOpen(item.id)}
            label={sentenceOf((r) => messages.resolve(r), item.question)}
            radius="md"
          >
            <span class="face">
              <QuestionCategoryIcon category={item.question.category} size="md" />
              <span class="text">
                <Text
                  msg={sentenceOf((r) => messages.resolve(r), item.question)}
                  role="body"
                  maxLines={2}
                />
                {#if asked(item) !== undefined}
                  <Text msg={asked(item)!} role="caption" tone="secondary" numeric />
                {/if}
                {#if item.answer !== undefined}
                  <span class="chip"><Tag label={item.answer} tone="accent" /></span>
                {:else if item.deadline !== undefined}
                  <span class="chip">
                    <TimerChip
                      kind="answer"
                      label={ref("ask.card.answerDue")}
                      startedAt={item.deadline.startedAt}
                      deadline={item.deadline.deadline}
                      pausedAt={item.deadline.pausedAt}
                      pausedReason={item.deadline.pausedReason}
                      remainingAtPause={item.deadline.remainingAtPause}
                      {now}
                    />
                  </span>
                {:else if item.status !== undefined}
                  <span class="chip"><Tag label={item.status} tone="neutral" /></span>
                {/if}
              </span>
              <Icon name="ui.chevronRight" size="sm" />
            </span>
          </Pressable>
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .history {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .row:first-child {
    border-block-start: 0;
  }

  .face {
    display: flex;
    text-align: start;
    align-items: center;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-300);
  }

  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .chip {
    padding-block-start: var(--wp-space-100);
  }
</style>
