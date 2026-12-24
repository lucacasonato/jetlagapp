<!--
  The questions asked in this run, newest first, filterable by category
  (04 §5.6). Each row is a compact QuestionCard; pressing one opens it. Both
  sides use it: the views are a seeker's or a hider's (the types differ), so a
  seeker's list can only draw what a seeker may see. The filter is a set of
  toggle chips, one per category that has a question, with a count.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import Chip from "../display/Chip.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { CATEGORY_NAME_KEYS } from "./keys.ts";
  import QuestionCard from "./QuestionCard.svelte";
  import { QUESTION_CATEGORIES, type QuestionView } from "./questions.ts";

  interface Props {
    questions: readonly QuestionView[];
    /** `undefined` shows every category. */
    filter?: QuestionCategory | undefined;
    onFilter?: ((filter: QuestionCategory | undefined) => void) | undefined;
    onSelect?: ((id: string) => void) | undefined;
    now?: Temporal.Instant | undefined;
  }

  const { questions, filter, onFilter, onSelect, now }: Props = $props();

  const messages = getMessagesContext();
  const counts = $derived(
    QUESTION_CATEGORIES.map((category) => ({
      category,
      count: questions.filter((q) => q.question.category === category).length,
    })).filter((entry) => entry.count > 0),
  );
  const shown = $derived(filter === undefined ? questions : questions.filter((q) => q.question.category === filter));
</script>

<section class="history" aria-label={messages.resolve({ key: "ask.history.label" })}>
  {#if questions.length === 0}
    <EmptyState title={{ key: "ask.history.emptyTitle" }} body={{ key: "ask.history.emptyBody" }} icon="category.matching" />
  {:else}
    {#if onFilter !== undefined && counts.length > 1}
      <div class="filters" role="group" aria-label={messages.resolve({ key: "ask.history.filter" })}>
        <Chip
          label={{ key: "ask.history.all", params: { count: questions.length } }}
          selected={filter === undefined}
          onPress={() => onFilter(undefined)}
        />
        {#each counts as entry (entry.category)}
          <Chip
            label={{ key: "ask.history.category", params: { name: messages.resolve({ key: CATEGORY_NAME_KEYS[entry.category] }), count: entry.count } }}
            selected={filter === entry.category}
            onPress={() => onFilter(entry.category)}
          />
        {/each}
      </div>
    {/if}
    <ol class="list">
      {#each shown as question (question.id)}
        <li>
          <QuestionCard {question} variant="compact" {now} onPress={onSelect === undefined ? undefined : () => onSelect(question.id)} />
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
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
