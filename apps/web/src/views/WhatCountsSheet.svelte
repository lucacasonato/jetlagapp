<!--
  What counts for one question on this map (03 §5.5): the rulebook's
  clarification and how many features of the category the map has. A view:
  props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    CategoryDefinitionCard,
    Heading,
    QuestionCategoryIcon,
    Sheet,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { WhatCountsView } from "./questions.ts";

  interface Props {
    /** Nothing while the sheet is closed. */
    counts: WhatCountsView | undefined;
    onClose: () => void;
  }

  const { counts, onClose }: Props = $props();

  let shown = $state.raw<WhatCountsView | undefined>(undefined);
  $effect(() => {
    if (counts !== undefined) shown = counts;
  });
  const view = $derived(counts ?? shown);
</script>

<Sheet
  open={counts !== undefined}
  title={ref("game.questions.counts.title")}
  size="fit"
  onDismiss={onClose}
>
  {#if view !== undefined}
    <div class="body" data-testid="what-counts">
      <Stack gap="300">
        {#if view.definition !== undefined}
          <CategoryDefinitionCard definition={view.definition} variant="full" />
        {:else}
          <div class="head">
            <QuestionCategoryIcon category={view.question.category} size="md" />
            <Heading
              level={3}
              msg={{ key: `question.category.${view.question.category}.name` }}
            />
          </div>
          <Text msg={view.body} role="body" as="p" />
        {/if}
      </Stack>
    </div>
  {/if}
</Sheet>

<style>
  .body {
    padding-block-end: var(--wp-space-400);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }
</style>
