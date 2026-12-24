<!--
  "Map rules" (04 §5.4; V2-1): what counts for each question category on the
  pinned map version. Definitions are grouped under a heading per category.
  Pressing a row opens its full definition below it, with the examples, the
  curator's note and "Show on map" (a list is always there, so the map is not
  needed to read it).

  `state`: `loading`, `ready`, `offline` (read from the pack on this device),
  `outdated` (the room pins an older version than the newest, read-only).
-->
<script lang="ts">
  import type { QuestionCategory } from "@jetlag/rules";
  import { getMessagesContext } from "../context/messages.ts";
  import Skeleton from "../display/Skeleton.svelte";
  import Banner from "../feedback/Banner.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import CategoryDefinitionCard from "./CategoryDefinitionCard.svelte";
  import { CATEGORY_NAME_KEYS } from "./keys.ts";
  import { QUESTION_CATEGORIES, type CategoryDefinitionView } from "./questions.ts";

  interface Props {
    mapVersion: string;
    categories: readonly CategoryDefinitionView[];
    state?: "loading" | "ready" | "offline" | "outdated";
    /** The newest version, for the `outdated` notice. */
    latestVersion?: string | undefined;
    selected?: string | undefined;
    onSelect?: ((id: string) => void) | undefined;
    onShowOnMap?: ((id: string) => void) | undefined;
  }

  const { mapVersion, categories, state = "ready", latestVersion, selected, onSelect, onShowOnMap }: Props = $props();

  const messages = getMessagesContext();
  const groups = $derived(
    QUESTION_CATEGORIES.map((category: QuestionCategory) => ({
      category,
      items: categories.filter((c) => c.category === category),
    })).filter((group) => group.items.length > 0),
  );
</script>

<section class="rules" data-state={state} aria-label={messages.resolve({ key: "ask.rules.label" })} aria-busy={state === "loading" || undefined}>
  <div class="head">
    <Heading level={1} msg={{ key: "ask.rules.title" }} />
    <Text msg={{ key: "ask.rules.version", params: { version: mapVersion } }} role="caption" tone="secondary" numeric />
  </div>

  {#if state === "offline"}
    <Banner tone="info" title={{ key: "ask.rules.offline" }} />
  {:else if state === "outdated"}
    <Banner
      tone="warning"
      title={{ key: "ask.rules.outdatedTitle" }}
      body={{ key: "ask.rules.outdatedBody", params: { version: mapVersion, latest: latestVersion ?? mapVersion } }}
    />
  {/if}

  {#if state === "loading"}
    <Skeleton shape="text" lines={4} />
  {:else if groups.length === 0}
    <EmptyState title={{ key: "ask.rules.emptyTitle" }} body={{ key: "ask.rules.emptyBody" }} icon="category.matching" level={2} />
  {:else}
    {#each groups as group (group.category)}
      <div class="group">
        <Heading level={2} msg={{ key: CATEGORY_NAME_KEYS[group.category] }} />
        <ul class="items">
          {#each group.items as definition (definition.id)}
            <li>
              {#if definition.id === selected}
                <CategoryDefinitionCard
                  {definition}
                  variant="full"
                  level={3}
                  onShowOnMap={state === "ready" || state === "offline" || state === "outdated" ? (onShowOnMap === undefined ? undefined : () => onShowOnMap(definition.id)) : undefined}
                />
              {:else}
                <CategoryDefinitionCard {definition} variant="row" onPress={onSelect === undefined ? undefined : () => onSelect(definition.id)} />
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  {/if}
</section>

<style>
  .rules {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .items {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
