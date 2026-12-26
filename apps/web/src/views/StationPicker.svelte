<!--
  The hider's station choice (03 §5.2, G21): search the official stations,
  pick one, declare it. Choosing is two steps so that a stray tap declares
  nothing. A view: props in, callbacks out (V2-17). The search text and the
  highlighted row are only what this control is showing.
-->
<script lang="ts">
  import {
    Button,
    ErrorState,
    RadioGroup,
    SearchField,
    Spinner,
    Stack,
    Tag,
    Text,
    userText,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import { filterStations } from "../lib/station-list.ts";
  import type { DeclareView, StationsView } from "./types.ts";

  interface Props {
    stations: StationsView;
    declare: DeclareView;
    onDeclare: (stationId: string) => void;
    onRetry: () => void;
  }

  const { stations, declare, onDeclare, onRetry }: Props = $props();

  let query = $state("");
  let chosen = $state<string | undefined>(undefined);

  const list = $derived(stations.kind === "ready" ? stations.list : []);
  const shown = $derived(filterStations(list, query));
  const options = $derived(
    shown.map((station) => ({
      value: station.id,
      label: userText(station.name),
    })),
  );
  const selected = $derived(chosen ?? declare.pending ?? declare.declared);
  const selectedName = $derived(list.find((s) => s.id === selected)?.name);
  const unchanged = $derived(
    selected === declare.declared && declare.pending === undefined,
  );
</script>

<div class="picker" data-testid="station-picker">
  {#if stations.kind === "loading" || stations.kind === "idle"}
    <div class="center">
      <Spinner size="md" label={ref("game.hiding.station.loading")} />
    </div>
  {:else if stations.kind === "unavailable"}
    <ErrorState
      title={ref("game.hiding.station.unavailableTitle")}
      body={ref("game.hiding.station.unavailableBody")}
      {onRetry}
      level={3}
    />
  {:else}
    <Stack gap="200">
      <SearchField
        label={ref("game.hiding.station.search")}
        placeholder={ref("game.hiding.station.search")}
        value={query}
        onInput={(value) => (query = value)}
      />
      <Text
        msg={ref("game.hiding.station.count", { count: shown.length })}
        role="caption"
        tone="secondary"
      />
      {#if shown.length === 0}
        <Text msg={ref("game.hiding.station.empty")} role="callout" />
      {:else}
        <div class="options" tabindex="-1">
          <RadioGroup
            label={ref("game.hiding.station.title")}
            {options}
            value={selected}
            onChange={(value) => (chosen = value)}
          />
        </div>
      {/if}
      {#if declare.declared !== undefined && selected === declare.declared}
        <Tag label={ref("game.hiding.station.declaredTag")} tone="success" icon="ui.check" />
      {/if}
      {#if declare.rejected}
        <Text msg={ref("game.hiding.station.rejected")} role="callout" tone="danger" />
      {/if}
      {#if declare.pending !== undefined}
        <Text msg={ref("game.hiding.station.waiting")} role="callout" tone="secondary" />
      {/if}
      <div data-testid="declare-station">
      <Button
        label={selectedName === undefined
          ? ref("game.hiding.station.choose")
          : ref("game.hiding.station.declare", { name: selectedName })}
        disabled={selected === undefined || unchanged}
        loading={declare.pending !== undefined}
        fullWidth
        onPress={() => {
          if (selected !== undefined) onDeclare(selected);
          chosen = undefined;
        }}
      />
      </div>
    </Stack>
  {/if}
</div>

<style>
  .picker {
    inline-size: 100%;
  }

  .center {
    display: flex;
    justify-content: center;
    padding: var(--wp-space-400);
  }

  /* The sheet title or the section heading names the list, so the legend
     stays for assistive technology only. */
  .options :global(legend) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .options {
    max-block-size: 16rem;
    overflow-y: auto;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
    border-radius: var(--wp-radius-md);
    padding: var(--wp-space-200);
  }
</style>
