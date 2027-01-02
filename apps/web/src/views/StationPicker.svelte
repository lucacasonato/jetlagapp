<!--
  The hider's station choice (03 §5.2, G21): a field-looking button opens the
  station search, a pick comes back as the choice, and the choice is declared.
  Choosing is two steps so that a stray tap declares nothing. The page holds
  no list: the search overlay has the only one, so a phone never has a list
  scrolling inside the page.

  A view: props in, callbacks out (V2-17). The query and what it finds come
  from the controller (`station-search.ts`). Which station was picked and not
  declared yet, and whether the search is open, are only what this control
  is showing.
-->
<script lang="ts">
  import {
    Button,
    ErrorState,
    Icon,
    List,
    ListItem,
    SearchOverlay,
    type SearchItem,
    SearchTrigger,
    Spinner,
    Stack,
    Text,
    userText,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type {
    DeclareView,
    StationHit,
    StationSearchView,
    StationsView,
  } from "./types.ts";

  interface Props {
    stations: StationsView;
    declare: DeclareView;
    search: StationSearchView;
    onQuery: (query: string) => void;
    onDeclare: (stationId: string) => void;
    onRetry: () => void;
  }

  const { stations, declare, search, onQuery, onDeclare, onRetry }: Props =
    $props();

  let open = $state(false);
  let chosen = $state<string | undefined>(undefined);

  const list = $derived(stations.kind === "ready" ? stations.list : []);
  const selected = $derived(chosen ?? declare.pending ?? declare.declared);
  const selectedStation = $derived(list.find((s) => s.id === selected));
  /** How far the selected station is, when the search knows. */
  const selectedDistance = $derived(
    selected === undefined ? undefined : search.distances.get(selected),
  );
  const unchanged = $derived(
    selected === declare.declared && declare.pending === undefined,
  );

  function item(hit: StationHit): SearchItem {
    return {
      id: hit.id,
      label: userText(hit.name),
      icon: "map.station",
      selected: hit.id === selected,
      trailing: hit.distanceM === undefined
        ? undefined
        : ref("game.hiding.station.distance", {
          distance: { metres: hit.distanceM },
        }),
    };
  }

  const suggestions = $derived(
    search.nearest.length === 0 ? [] : [{
      id: "nearest",
      title: ref("game.hiding.station.nearest"),
      items: search.nearest.map(item),
    }],
  );
  const results = $derived(search.results.map(item));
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
    <Stack gap="300">
      <div data-testid="station-search">
        <SearchTrigger
          label={ref("game.hiding.station.search")}
          placeholder={ref("game.hiding.station.search")}
          onPress={() => (open = true)}
        />
      </div>
      <!-- The choice that is not declared yet. The panel says what is. -->
      {#if selectedStation !== undefined && !unchanged}
        <div data-testid="station-choice" data-station={selectedStation.id}>
          <List label={ref("game.hiding.station.chosen")}>
            <ListItem
              title={userText(selectedStation.name)}
              subtitle={selectedDistance === undefined
              ? undefined
              : ref("game.hiding.station.away", {
                distance: { metres: selectedDistance },
              })}
            >
              {#snippet leading()}
                <Icon name="map.station" size="md" />
              {/snippet}
            </ListItem>
          </List>
        </div>
      {/if}
      {#if declare.rejected}
        <Text msg={ref("game.hiding.station.rejected")} role="callout" tone="danger" />
      {/if}
      {#if declare.pending !== undefined}
        <Text msg={ref("game.hiding.station.waiting")} role="callout" tone="secondary" />
      {/if}
      <div data-testid="declare-station">
        <Button
          label={selectedStation === undefined
          ? ref("game.hiding.station.choose")
          : ref("game.hiding.station.declare", { name: selectedStation.name })}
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
    <SearchOverlay
      bind:open
      label={ref("game.hiding.station.search")}
      placeholder={ref("game.hiding.station.searchPlaceholder")}
      query={search.query}
      {onQuery}
      {suggestions}
      {results}
      more={search.total > search.results.length
      ? ref("game.hiding.station.more", {
        shown: search.results.length,
        total: search.total,
      })
      : undefined}
      empty={ref("game.hiding.station.empty")}
      hint={ref("game.hiding.station.hint")}
      onPick={(id) => {
        chosen = id;
        onQuery("");
      }}
      onClose={() => onQuery("")}
    />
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
</style>
