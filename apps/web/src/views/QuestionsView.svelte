<!--
  The Questions tab (03 §5.5, §6.5): the catalog of the room's questions with
  what each costs and why one cannot be asked, the history of this run, and
  the thermometer in progress, docked at the bottom. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import { Banner, Button, SegmentedControl, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import CatalogList from "./CatalogList.svelte";
  import HistoryList from "./HistoryList.svelte";
  import type {
    CatalogView,
    HistoryItem,
    QuestionCategory,
    ThermometerView,
  } from "./questions.ts";
  import ThermometerDock from "./ThermometerDock.svelte";

  interface Props {
    tab: "ask" | "history";
    catalog: CatalogView;
    history: readonly HistoryItem[];
    now: Temporal.Instant;
    selected: QuestionCategory | undefined;
    filter: QuestionCategory | undefined;
    thermometer: ThermometerView | undefined;
    /** Seekers ask. Spectators read. */
    canAsk: boolean;
    /** The room's size leaves out the tentacle questions. */
    noTentacles: boolean;
    onTab: (tab: "ask" | "history") => void;
    onSelect: (category: QuestionCategory) => void;
    onFilter: (category: QuestionCategory | undefined) => void;
    onAsk: (id: string) => void;
    onWhatCounts: (id: string) => void;
    onOpenQuestion: (id: string) => void;
    onFinishThermometer: () => void;
    onCancelThermometer: () => void;
    onRetryLocation: () => void;
    onMapRules: () => void;
  }

  const {
    tab,
    catalog,
    history,
    now,
    selected,
    filter,
    thermometer,
    canAsk,
    noTentacles,
    onTab,
    onSelect,
    onFilter,
    onAsk,
    onWhatCounts,
    onOpenQuestion,
    onFinishThermometer,
    onCancelThermometer,
    onRetryLocation,
    onMapRules,
  }: Props = $props();
</script>

<div class="tab" data-testid="questions-tab" data-tab={tab}>
  <Stack gap="400" padding="400">
    <div class="switch">
      <div class="control">
        <SegmentedControl
          label={ref("game.questions.tab.label")}
          options={[
            { value: "ask", label: ref("game.questions.tab.ask") },
            { value: "history", label: ref("game.questions.tab.history") },
          ]}
          value={tab}
          onChange={(value) => onTab(value === "history" ? "history" : "ask")}
        />
      </div>
      <Button
        label={ref("game.questions.mapRules")}
        variant="tertiary"
        onPress={onMapRules}
      />
    </div>

    {#if tab === "ask"}
      {#if !canAsk}
        <Text
          msg={ref("game.questions.spectator")}
          role="callout"
          tone="secondary"
        />
      {/if}
      {#if catalog.gate !== undefined}
        <div data-testid="questions-gate">
          <Banner tone="info" title={catalog.gate} />
        </div>
      {/if}
      <div data-testid="question-catalog">
        <CatalogList
          {catalog}
          {selected}
          {canAsk}
          {onSelect}
          {onAsk}
          {onWhatCounts}
        />
      </div>
      {#if noTentacles}
        <Text
          msg={ref("game.questions.noTentacles")}
          role="caption"
          tone="secondary"
        />
      {/if}
    {:else}
      <div data-testid="question-history">
        <HistoryList
          items={history}
          {now}
          {filter}
          {onFilter}
          onOpen={onOpenQuestion}
        />
      </div>
    {/if}
  </Stack>
  {#if thermometer !== undefined && canAsk}
    <ThermometerDock
      {thermometer}
      onFinish={onFinishThermometer}
      onCancel={onCancelThermometer}
      {onRetryLocation}
    />
  {/if}
</div>

<style>
  .tab {
    inline-size: 100%;
    max-inline-size: 40rem;
  }

  .switch {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }

  .control {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
</style>
