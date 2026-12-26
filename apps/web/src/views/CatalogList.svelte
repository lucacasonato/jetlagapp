<!--
  The questions of the room to pick from (03 §5.5): the categories as tiles with
  what a question costs and how many are left, and under them the picked
  category as one list: its name and cost once, then a row per question with
  what asking again costs, why it cannot be asked, and the actions. A view:
  props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Button,
    getMessagesContext,
    Heading,
    IconButton,
    QuestionCategoryIcon,
    QuestionCategoryTile,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { CatalogView, QuestionCategory } from "./questions.ts";
  import { sentenceOf } from "./sentence.ts";

  interface Props {
    catalog: CatalogView;
    selected: QuestionCategory | undefined;
    /** Seekers ask. Spectators read. */
    canAsk: boolean;
    onSelect: (category: QuestionCategory) => void;
    onAsk: (id: string) => void;
    onWhatCounts: (id: string) => void;
  }

  const { catalog, selected, canAsk, onSelect, onAsk, onWhatCounts }: Props =
    $props();

  const messages = getMessagesContext();
  const rows = $derived(
    catalog.rows.filter((row) => row.category === selected),
  );
  const tile = $derived(
    catalog.categories.find((c) => c.category === selected),
  );

  // On a phone the list is under the tiles, below the fold: bring it up when
  // a category is picked.
  let section = $state<HTMLElement>();
  let shown: QuestionCategory | undefined;
  $effect(() => {
    if (selected !== shown && section !== undefined) {
      section.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    shown = selected;
  });
</script>

<div class="catalog">
  <ul class="tiles">
    {#each catalog.categories as entry (entry.category)}
      <li>
        <QuestionCategoryTile
          category={entry.category}
          cost={entry.cost}
          remaining={entry.remaining}
          total={entry.total}
          state={entry.state ?? "available"}
          disabledReason={entry.disabledReason}
          selected={entry.category === selected}
          onPress={() => onSelect(entry.category)}
        />
      </li>
    {/each}
  </ul>

  {#if selected !== undefined && tile !== undefined}
    <section bind:this={section} class="list" aria-labelledby="category-name">
      <div class="head">
        <QuestionCategoryIcon category={selected} size="md" />
        <div class="names">
          <Heading
            level={2}
            id="category-name"
            msg={{ key: `question.category.${selected}.name` }}
          />
          <Text
            msg={ref("ask.tile.cost", {
              draw: tile.cost.draw,
              keep: tile.cost.keep,
            })}
            role="caption"
            tone="secondary"
            numeric
          />
        </div>
      </div>
      <ul class="rows">
        {#each rows as row (row.id)}
          <li
            class="row"
            data-testid="question-row"
            data-category={row.category}
            data-question={row.id}
            data-blocked={row.blocked || undefined}
          >
            <div class="text">
              <Text
                msg={sentenceOf((r) => messages.resolve(r), row.question)}
                role="body"
                as="p"
              />
              {#if row.repetition > 1}
                <Text
                  msg={ref("ask.card.askedBefore", { times: row.repetition })}
                  role="caption"
                  tone="warning"
                  numeric
                />
              {/if}
              {#if row.reason !== undefined}
                <Text msg={row.reason} role="caption" tone="secondary" />
              {/if}
            </div>
            <div class="actions">
              {#if canAsk}
                <Button
                  label={ref("ask.card.ask")}
                  disabled={row.blocked}
                  disabledReason={row.reason ?? catalog.gate}
                  onPress={() => onAsk(row.id)}
                />
              {/if}
              <IconButton
                icon="ui.info"
                label={ref("ask.card.whatCounts")}
                onPress={() => onWhatCounts(row.id)}
              />
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .catalog {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .tiles,
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: var(--wp-space-300);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    scroll-margin-block-start: var(--wp-space-200);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .names {
    display: flex;
    flex-direction: column;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-200);
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-100);
  }
</style>
