<!--
  What counts for one question on the pinned map (04 §5.4; V2-1): the
  definition, how many there are, examples that are in and out, and the
  curator's note. The map decides what counts, so seekers do not have to agree
  on it.

  `row` is one entry of the Map rules list (it can be pressed). `compact` sits
  inside the composer and the answer controls behind "What counts?". `full` is
  the detail view.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import QuestionCategoryIcon from "./QuestionCategoryIcon.svelte";
  import type { CategoryDefinitionView } from "./questions.ts";

  interface Props {
    definition: CategoryDefinitionView;
    variant?: "row" | "compact" | "full";
    onPress?: (() => void) | undefined;
    onShowOnMap?: (() => void) | undefined;
    /** Heading level of the name in the full variant. */
    level?: 2 | 3 | 4;
  }

  const { definition, variant = "full", onPress, onShowOnMap, level = 3 }: Props = $props();

  const count = $derived({ key: "ask.definition.count", params: { count: definition.count } });
  const version = $derived({ key: "ask.definition.version", params: { version: definition.mapVersion } });
  const lines = $derived(variant === "full" ? undefined : variant === "row" ? 2 : 3);
</script>

{#snippet head()}
  <span class="head">
    <QuestionCategoryIcon category={definition.category} size="md" />
    <span class="names">
      <Text msg={definition.name} role={variant === "row" ? "bodyStrong" : "headline"} />
      <Text msg={count} role="caption" tone="secondary" numeric />
    </span>
  </span>
{/snippet}

{#snippet body()}
  <Text msg={definition.definition} role="callout" tone="secondary" maxLines={lines} as="p" />
{/snippet}

{#if variant === "row"}
  <div class="card row" data-category={definition.category}>
    {#if onPress !== undefined}
      <Pressable {onPress} radius="md">
        <span class="inner">
          {@render head()}
          {@render body()}
        </span>
      </Pressable>
    {:else}
      <span class="inner">
        {@render head()}
        {@render body()}
      </span>
    {/if}
  </div>
{:else}
  <div class="card" data-variant={variant} data-category={definition.category}>
    <span class="inner">
      {#if variant === "full"}
        <Heading level={level} msg={definition.name} />
        <Text msg={count} role="caption" tone="secondary" numeric />
      {:else}
        {@render head()}
      {/if}
      {@render body()}
      {#if variant === "full"}
        {#if definition.includedExamples !== undefined && definition.includedExamples.length > 0}
          <div class="examples">
            <Text msg={{ key: "ask.definition.included" }} role="label" tone="success" as="p" />
            <ul class="list">
              {#each definition.includedExamples as example, index (index)}
                <li><Text msg={example} role="callout" /></li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if definition.excludedExamples !== undefined && definition.excludedExamples.length > 0}
          <div class="examples">
            <Text msg={{ key: "ask.definition.excluded" }} role="label" tone="danger" as="p" />
            <ul class="list">
              {#each definition.excludedExamples as example, index (index)}
                <li><Text msg={example} role="callout" /></li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if definition.curatorNote !== undefined}
          <div class="note">
            <Text msg={{ key: "ask.definition.curatorNote" }} role="label" tone="secondary" as="p" />
            <Text msg={definition.curatorNote} role="callout" as="p" />
          </div>
        {/if}
        <Text msg={version} role="caption" tone="tertiary" as="p" />
        {#if onShowOnMap !== undefined}
          <Button label={{ key: "ask.definition.showOnMap" }} icon="ui.locationPin" variant="secondary" onPress={onShowOnMap} />
        {/if}
      {/if}
    </span>
  </div>
{/if}

<style>
  .card {
    box-sizing: border-box;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .card[data-variant="compact"] {
    background: var(--wp-sys-surface-sunken);
  }

  .inner {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    text-align: start;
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

  .examples,
  .note {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
  }

  .list {
    margin: 0;
    padding-inline-start: var(--wp-space-500);
  }

  .note {
    padding-inline-start: var(--wp-space-300);
    border-inline-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }
</style>
