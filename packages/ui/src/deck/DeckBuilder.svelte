<!--
  The deck builder (03 §4.2 step 3, 01 §5.6): every card type of the room's
  sets with its count, grouped as time bonuses, powerups and curses, a live
  mix against the recommended 50 / 25 / 25, presets, quick filters and what the
  pinned map says about each card. A view: it draws `model` and reports
  through `actions`.

  Narrow: one column. The mix and the controls come first, the list follows,
  and Done is a foot at the end, which stays at the bottom with `stickyFoot`. Wide (the builder is 48 rem or
  more wide): the list is on the start side and the mix, presets, filters and
  Done are a panel that stays in view on the end side.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Chip from "../display/Chip.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import SegmentedControl from "../inputs/SegmentedControl.svelte";
  import type { DeckBuilderActions, DeckBuilderModel } from "./deck.ts";
  import DeckCardRow from "./DeckCardRow.svelte";
  import DeckRatioBar from "./DeckRatioBar.svelte";

  interface Props {
    model: DeckBuilderModel;
    actions: DeckBuilderActions;
    /**
     * Narrow: Done stays at the bottom of the screen while the list scrolls
     * under it. For a page that scrolls in a box of its own, which is what it
     * sticks to. Otherwise Done follows the list.
     */
    stickyFoot?: boolean;
  }

  const { model, actions, stickyFoot = false }: Props = $props();

  const messages = getMessagesContext();
  const titleId = $props.id();
  const mapFilter = $derived(model.filters.find((filter) => filter.id === "map"));
  const anyFilter = $derived(model.filters.some((filter) => filter.active));
  const description = $derived(model.presets.find((preset) => preset.id === model.preset)?.description);
</script>

<div class="root">
<section class="builder" aria-labelledby={titleId} data-testid="deck-builder">
  <div class="aside">
    <div class="panel">
      <Heading id={titleId} msg={{ key: "rooms.deck.title" }} level={2} />
      <DeckRatioBar buckets={model.buckets} total={model.total} />

      {#if model.problem !== undefined}
        <Banner tone="danger" title={model.problem} />
      {/if}
      {#if model.mapNote !== undefined}
        <div class="map-note">
          <Text msg={model.mapNote} role="callout" tone="secondary" />
          {#if mapFilter !== undefined && !mapFilter.active}
            <Button variant="tertiary" label={{ key: "rooms.deck.showThem" }} onPress={() => actions.onFilter("map")} />
          {/if}
        </div>
      {/if}

      {#if model.presets.length > 0}
        <div class="block">
          <Text msg={{ key: "rooms.deck.preset.label" }} role="label" tone="secondary" />
          <SegmentedControl
            label={{ key: "rooms.deck.preset.label" }}
            options={model.presets.map((preset) => ({ value: preset.id, label: preset.label }))}
            value={model.preset}
            onChange={actions.onPreset}
          />
          {#if description !== undefined}
            <Text msg={description} role="footnote" tone="secondary" />
          {/if}
        </div>
      {/if}

      <div class="block">
        <Text msg={{ key: "rooms.deck.filters.label" }} role="label" tone="secondary" />
        <div class="chips" role="group" aria-label={messages.resolve({ key: "rooms.deck.filters.label" })}>
          {#each model.filters as filter (filter.id)}
            <Chip label={filter.label} selected={filter.active} onPress={() => actions.onFilter(filter.id)} />
          {/each}
        </div>
        {#if model.match !== undefined}
          <div class="match" data-testid="deck-match">
            <Text
              msg={{ key: "rooms.deck.match", params: { shown: model.match.shown, inDeck: model.match.inDeck } }}
              role="callout"
              numeric
            />
            <div class="bulk">
              <Button
                variant="secondary"
                label={{ key: "rooms.deck.filterRemove" }}
                disabled={model.match.inDeck === 0}
                onPress={actions.onFilterRemove}
              />
              <Button
                variant="secondary"
                label={{ key: "rooms.deck.filterRestore" }}
                disabled={model.match.full === model.match.shown}
                onPress={actions.onFilterRestore}
              />
            </div>
          </div>
        {/if}
      </div>

      {#if model.customised}
        <div class="reset">
          <Button variant="tertiary" label={{ key: "rooms.deck.reset" }} onPress={actions.onReset} />
        </div>
      {/if}
    </div>
    <footer class="foot" data-sticky={stickyFoot || undefined}>
      <Button label={{ key: "rooms.deck.done" }} size="lg" fullWidth onPress={actions.onDone} />
    </footer>
  </div>

  <div class="list">
    {#each model.groups as group (group.id)}
      <section class="group" aria-labelledby={`${titleId}-${group.id}`} data-testid={`deck-group-${group.id}`}>
        <div class="group-head">
          <Heading id={`${titleId}-${group.id}`} msg={group.title} level={3} />
          <Text msg={{ key: "rooms.deck.group.count", params: { count: group.inDeck } }} role="callout" tone="secondary" numeric />
        </div>
        {#if group.note !== undefined}
          <Text msg={group.note} role="footnote" tone="secondary" />
        {/if}
        <ul class="cards">
          {#each group.cards as card, index (card.id)}
            {#if card.expansion && !group.cards[index - 1]?.expansion && index > 0}
              <li class="subhead">
                <Text msg={{ key: "rooms.deck.card.expansion" }} role="label" tone="secondary" />
              </li>
            {/if}
            <DeckCardRow {card} onCount={(count) => actions.onCount(card.id, count)} />
          {/each}
        </ul>
      </section>
    {/each}
    {#if anyFilter && model.match?.shown === 0}
      <Text msg={{ key: "rooms.deck.noMatch" }} tone="secondary" />
    {/if}
  </div>
</section>
</div>

<style>
  /* The container of the width query: a query reaches what is inside it. */
  .root {
    container-type: inline-size;
    min-inline-size: 0;
  }

  .builder {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    min-inline-size: 0;
  }

  /* Narrow: the aside's parts join the column, so the foot can come last. */
  .aside {
    display: contents;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    order: 0;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-600);
    padding-block-end: var(--wp-space-400);
    order: 1;
  }

  .foot {
    order: 2;
    padding-block: var(--wp-space-200);
  }

  .foot[data-sticky] {
    position: sticky;
    /* Above the switches, which are drawn in a layer of their own. */
    z-index: 1;
    inset-block-end: 0;
    background: var(--wp-sys-surface-base);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .match {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .bulk {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .reset {
    display: flex;
    justify-content: flex-start;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .group-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--wp-space-300);
    padding-block-end: var(--wp-space-100);
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .map-note {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  .subhead {
    padding-block: var(--wp-space-300) var(--wp-space-100);
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .cards {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  @container (min-width: 48rem) {
    .builder {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 24rem;
      gap: var(--wp-space-800);
      align-items: start;
    }

    .list {
      grid-column: 1;
      grid-row: 1;
    }

    .aside {
      display: flex;
      flex-direction: column;
      gap: var(--wp-space-400);
      grid-column: 2;
      grid-row: 1;
      position: sticky;
      inset-block-start: var(--wp-space-400);
      box-sizing: border-box;
      padding: var(--wp-space-400);
      border: 1px solid var(--wp-sys-border-subtle);
      border-radius: var(--wp-radius-lg);
      background: var(--wp-sys-surface-raised);
    }

    .foot,
    .foot[data-sticky] {
      position: static;
      margin: 0;
      padding: 0;
      border: 0;
      background: none;
    }
  }
</style>
