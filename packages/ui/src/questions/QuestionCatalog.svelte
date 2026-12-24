<!--
  Where seekers browse and pick a question (04 §5.6; 03 §5.3). Category tiles
  on top show the cost and how many are left; the selected category lists its
  questions as catalog cards. A question asked before is marked "Asked before,
  costs 2×". A question that a curse or the size blocks stays in the list,
  disabled, with the reason. Questions that a secret curse removes are not in
  the list at all: this component draws what it is given.

  A tile whose category is blocked is disabled with its reason, and a category
  with nothing left says "All asked". Seekers only: the entries are seekers'
  views.
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import { getMessagesContext } from "../context/messages.ts";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Heading from "../foundations/Heading.svelte";
  import { CATEGORY_NAME_KEYS } from "./keys.ts";
  import QuestionCard from "./QuestionCard.svelte";
  import QuestionCategoryTile from "./QuestionCategoryTile.svelte";
  import type { CatalogCategory, SeekerQuestion } from "./questions.ts";

  interface Props {
    categories: readonly CatalogCategory[];
    /** Every question of the room's size, as catalog cards. */
    entries: readonly SeekerQuestion[];
    selected?: QuestionCategory | undefined;
    onSelect?: ((category: QuestionCategory) => void) | undefined;
    onAsk?: ((id: string) => void) | undefined;
    onWhatCounts?: ((id: string) => void) | undefined;
  }

  const { categories, entries, selected, onSelect, onAsk, onWhatCounts }: Props = $props();

  const messages = getMessagesContext();
  const shown = $derived(selected === undefined ? [] : entries.filter((e) => e.question.category === selected));
</script>

<section class="catalog" aria-label={messages.resolve({ key: "ask.catalog.label" })}>
  <ul class="tiles">
    {#each categories as entry (entry.category)}
      <li>
        <QuestionCategoryTile
          category={entry.category}
          cost={entry.cost}
          remaining={entry.remaining}
          total={entry.total}
          state={entry.state ?? "available"}
          disabledReason={entry.disabledReason}
          selected={entry.category === selected}
          onPress={onSelect === undefined ? undefined : () => onSelect(entry.category)}
        />
      </li>
    {/each}
  </ul>

  {#if selected === undefined}
    <EmptyState title={{ key: "ask.catalog.pickTitle" }} body={{ key: "ask.catalog.pickBody" }} icon="category.matching" level={3} />
  {:else}
    <Heading level={2} msg={{ key: CATEGORY_NAME_KEYS[selected] }} />
    <ul class="questions">
      {#each shown as entry (entry.id)}
        <li>
          <QuestionCard
            question={entry}
            variant="full"
            onAsk={onAsk === undefined ? undefined : () => onAsk(entry.id)}
            onWhatCounts={onWhatCounts === undefined ? undefined : () => onWhatCounts(entry.id)}
          />
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .catalog {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .questions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
