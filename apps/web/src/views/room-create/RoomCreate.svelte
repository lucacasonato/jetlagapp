<!--
  Create room (03 §4.2, L1). On a phone it is a five-step stepper with its
  actions at the foot. On a wide screen it is one page of sections with the
  room as it will be created beside it. A view: it draws `model` and reports
  every action through `actions` (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Button,
    DeckBuilder,
    EmptyState,
    FlowStepper,
    Heading,
    PinnedFoot,
    RoomSettingsSummary,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import MapStep from "./MapStep.svelte";
  import ReviewStep from "./ReviewStep.svelte";
  import RulesStep from "./RulesStep.svelte";
  import ScheduleStep from "./ScheduleStep.svelte";
  import Section from "./Section.svelte";
  import SizeStep from "./SizeStep.svelte";
  import type { RoomCreateActions, RoomCreateModel, StepId } from "./types.ts";

  interface Props {
    model: RoomCreateModel;
    actions: RoomCreateActions;
  }

  const { model, actions }: Props = $props();

  /** The builder opens at its top, wherever the page was scrolled. */
  function atTop(node: HTMLElement): void {
    node.scrollIntoView({ block: "start" });
  }

  const current = $derived(model.stepIds[model.step] as StepId);
  const title = (id: StepId) => model.steps[model.stepIds.indexOf(id)]!.title;
</script>

{#snippet step(id: StepId, heading: boolean)}
  <Section {id} title={title(id)} {heading}>
    {#if id === "map"}
      <MapStep model={model.map} {actions} />
    {:else if id === "size"}
      <SizeStep model={model.size} {actions} />
    {:else if id === "rules"}
      <RulesStep model={model.rules} {actions} />
    {:else if id === "schedule"}
      <ScheduleStep model={model.schedule} {actions} />
    {:else}
      <ReviewStep
        model={model.review}
        stepIds={model.stepIds}
        {actions}
        editable={!heading}
      />
    {/if}
  </Section>
{/snippet}

{#snippet failure()}
  {#if model.failure !== undefined}
    <div data-testid="create-failure">
      <Banner tone="danger" urgent title={model.failure} />
    </div>
  {/if}
{/snippet}

{#snippet deckBuilder(builder: NonNullable<typeof model.deckBuilder>)}
  <div data-testid="deck-page" {@attach atTop}>
    <DeckBuilder model={builder} actions={actions.deck} stickyFoot={!model.wide} />
  </div>
{/snippet}

{#if model.locked}
  <div class="locked" data-testid="room-create-locked">
    <EmptyState
      variant="locked"
      title={ref("rooms.create.locked.title")}
      body={ref("rooms.create.locked.body")}
      action={{ label: ref("rooms.create.locked.action"), onPress: actions.onUnlock }}
    />
  </div>
{:else if model.wide && model.deckBuilder !== undefined}
  <div class="wide-deck" data-testid="room-create">
    {@render deckBuilder(model.deckBuilder)}
  </div>
{:else if model.wide}
  <div class="wide" data-testid="room-create">
    <div class="sections">
      <Stack gap="800">
        {#each model.stepIds.slice(0, -1) as id (id)}
          {@render step(id, true)}
        {/each}
      </Stack>
    </div>
    <aside class="aside" aria-label={undefined}>
      <Stack gap="400">
        <Heading msg={ref("rooms.create.summary.title")} level={2} />
        {#if model.summary !== undefined}
          <RoomSettingsSummary room={model.summary} />
        {:else}
          <Text msg={ref("rooms.create.summary.empty")} tone="secondary" />
        {/if}
        {#if model.review.issues.length > 0}
          <Stack gap="100">
            {#each model.review.issues as issue, index (index)}
              <Text msg={issue.text} role="callout" tone="danger" />
            {/each}
          </Stack>
        {/if}
        {@render failure()}
        <Button
          label={ref("rooms.create.create")}
          loading={model.submitting}
          fullWidth
          size="lg"
          onPress={actions.onCreate}
        />
      </Stack>
    </aside>
  </div>
{:else}
  <div class="narrow" data-testid="room-create">
    {#if model.deckBuilder === undefined}
      <div class="stepper">
        <FlowStepper steps={model.steps} current={model.step} backSlot={false} />
      </div>
    {/if}
    <div class="body" data-deck={model.deckBuilder !== undefined || undefined}>
      {#if model.deckBuilder !== undefined}
        {@render deckBuilder(model.deckBuilder)}
      {:else}
        {@render step(current, false)}
      {/if}
    </div>
    {#if model.deckBuilder === undefined}
    <PinnedFoot column="medium">
      <Stack gap="200">
        {@render failure()}
        <div class="actions" data-first={model.step === 0 || undefined}>
          {#if model.step > 0}
            <Button
              variant="secondary"
              label={ref("rooms.create.back")}
              size="lg"
              onPress={actions.onBack}
            />
          {/if}
          {#if model.last}
            <Button
              label={ref("rooms.create.create")}
              loading={model.submitting}
              fullWidth
              size="lg"
              onPress={actions.onCreate}
            />
          {:else}
            <Button
              label={ref("rooms.create.next")}
              fullWidth
              size="lg"
              onPress={actions.onNext}
            />
          {/if}
        </div>
      </Stack>
    </PinnedFoot>
    {/if}
  </div>
{/if}

<style>
  .narrow {
    display: flex;
    flex-direction: column;
    min-block-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }

  /* The stepper has no side padding of its own: it takes the content's. */
  .stepper {
    padding-inline: var(--wp-space-400);
  }

  .body {
    flex: 1;
    padding: var(--wp-space-200) var(--wp-space-400) var(--wp-space-600);
  }

  .body[data-deck] {
    padding-block-end: 0;
  }

  .actions {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--wp-space-200);
  }

  .actions[data-first] {
    grid-template-columns: minmax(0, 1fr);
  }

  .wide {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 22rem;
    gap: var(--wp-space-800);
    align-items: start;
    max-inline-size: 70rem;
    padding: var(--wp-space-400) var(--wp-space-600) var(--wp-space-1000);
  }

  .wide-deck {
    max-inline-size: 70rem;
    padding: var(--wp-space-400) var(--wp-space-600) var(--wp-space-1000);
  }

  .sections {
    min-inline-size: 0;
    max-inline-size: 40rem;
  }

  .aside {
    position: sticky;
    inset-block-start: var(--wp-space-400);
    padding: var(--wp-space-400);
    border: 1px solid var(--wp-sys-border-subtle);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .locked {
    max-inline-size: 40rem;
    padding: var(--wp-space-400);
  }
</style>
