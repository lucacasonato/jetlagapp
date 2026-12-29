<!--
  The stations step (04 §5.7 `StationCurator`, 02 §1.6). The valid station
  set is what the game is played on, and a station's name here is its
  official name ("Station name's length" counts it).

  - The list: search, a filter (all, included, excluded, with issues, each
    with its count), a row per station with its mark, modes and any issue,
    and "Add a station". It shows the first 200 matches; a search narrows it.
    It is the list alternative to the map: a row selects the station there.
  - A selected station: rename it (with its length as players count it),
    include or exclude it (with a reason), see its issue, and merge it with
    the duplicates the screen found nearby (pick them, then merge).
  - Adding: "Add a station" asks for a press on the map (`placing`); once the
    screen has the place (`placed`), a name and its modes, then Add.

  It reports through callbacks; the screen changes the draft.
-->
<script lang="ts">
  import { TRANSIT_MODES, type TransitMode } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import Chip from "../display/Chip.svelte";
  import Tag from "../display/Tag.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import SearchField from "../inputs/SearchField.svelte";
  import SegmentedControl from "../inputs/SegmentedControl.svelte";
  import Select from "../inputs/Select.svelte";
  import Switch from "../inputs/Switch.svelte";
  import TextField from "../inputs/TextField.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { type MsgRef, userText } from "../msg.ts";
  import MapSymbol from "./MapSymbol.svelte";
  import {
    EXCLUDE_REASONS,
    type ExcludeReason,
    nameLength,
    type StationFilter,
    type StationView,
  } from "./map-editor.ts";

  interface Props {
    stations: readonly StationView[];
    selected?: string | undefined;
    filter?: StationFilter;
    query?: string;
    /** Waiting for a press on the map for a new station. */
    placing?: boolean;
    /** Where the new station goes, once pressed. */
    placed?: readonly [number, number] | undefined;
    /** Stations that look like the selected one (same name, close by). */
    duplicates?: readonly StationView[];
    /** Duplicates picked for a merge. */
    picked?: ReadonlySet<string>;
    onSelect?: ((id: string | undefined) => void) | undefined;
    onRename?: ((id: string, name: string) => void) | undefined;
    onInclude?: ((id: string, included: boolean, reason?: ExcludeReason) => void) | undefined;
    onPick?: ((id: string, picked: boolean) => void) | undefined;
    /** Merge `ids` into `into`, which keeps its name and place. */
    onMerge?: ((into: string, ids: readonly string[]) => void) | undefined;
    onStartPlacing?: (() => void) | undefined;
    onCancelPlacing?: (() => void) | undefined;
    onAdd?: ((station: { name: string; modes: readonly TransitMode[] }) => void) | undefined;
    onFilter?: ((filter: StationFilter) => void) | undefined;
    onQuery?: ((query: string) => void) | undefined;
  }

  const {
    stations,
    selected,
    filter = "all",
    query = "",
    placing = false,
    placed,
    duplicates = [],
    picked = new Set<string>(),
    onSelect,
    onRename,
    onInclude,
    onPick,
    onMerge,
    onStartPlacing,
    onCancelPlacing,
    onAdd,
    onFilter,
    onQuery,
  }: Props = $props();

  const messages = getMessagesContext();
  const noop = (): void => {};
  const LIMIT = 200;

  const station = $derived(stations.find((s) => s.id === selected));

  const counts = $derived({
    all: stations.length,
    included: stations.filter((s) => s.state !== "excluded").length,
    excluded: stations.filter((s) => s.state === "excluded").length,
    issues: stations.filter((s) => s.issue !== undefined).length,
  });

  const matches = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase(messages.locale);
    return stations.filter((s) => {
      if (filter === "included" && s.state === "excluded") return false;
      if (filter === "excluded" && s.state !== "excluded") return false;
      if (filter === "issues" && s.issue === undefined) return false;
      return q === "" || s.name.toLocaleLowerCase(messages.locale).includes(q);
    });
  });

  function modesText(modes: readonly TransitMode[]): string {
    return modes.map((m) => messages.resolve({ key: `maps.editor.mode.${m}` })).join(", ");
  }

  function meta(s: StationView): MsgRef {
    return { key: `maps.editor.station.meta.${s.state}`, params: { modes: modesText(s.modes) } };
  }

  // The rename field, reset when another station is selected.
  let name = $state("");
  let shownFor: string | undefined;
  $effect(() => {
    if (station?.id !== shownFor) {
      shownFor = station?.id;
      name = station?.name ?? "";
    }
  });
  const trimmed = $derived(name.trim());

  let reason = $state<ExcludeReason>("duplicate");

  // The new station's form.
  let newName = $state("");
  let newModes = $state<TransitMode[]>([]);
  let tried = $state(false);
  $effect(() => {
    if (placed === undefined) {
      newName = "";
      newModes = [];
      tried = false;
    }
  });

  function add(): void {
    tried = true;
    if (newName.trim() === "" || newModes.length === 0) return;
    onAdd?.({ name: newName.trim(), modes: newModes });
  }
</script>

<div class="station-editor" data-station-editor>
  {#if placed !== undefined}
    <section class="card" data-adding aria-labelledby="station-add-title">
      <Text msg={{ key: "maps.editor.station.addTitle" }} role="headline" as="h3" id="station-add-title" />
      <TextField
        label={{ key: "maps.editor.station.name" }}
        value={newName}
        required
        maxlength={200}
        supportingText={{ key: "maps.editor.station.length", params: { count: nameLength(newName.trim(), messages.locale) } }}
        error={tried && newName.trim() === "" ? { key: "maps.editor.station.nameNeeded" } : undefined}
        onInput={(v) => (newName = v)}
      />
      <div class="modes" role="group" aria-label={messages.resolve({ key: "maps.editor.station.modes" })}>
        {#each TRANSIT_MODES as mode (mode)}
          <Chip
            variant="filter"
            label={{ key: `maps.editor.mode.${mode}` }}
            selected={newModes.includes(mode)}
            onPress={() => (newModes = newModes.includes(mode) ? newModes.filter((m) => m !== mode) : [...newModes, mode])}
          />
        {/each}
      </div>
      {#if tried && newModes.length === 0}
        <Text msg={{ key: "maps.editor.station.modesNeeded" }} role="footnote" tone="danger" />
      {/if}
      <div class="row end">
        <Button variant="tertiary" label={{ key: "maps.editor.cancel" }} onPress={onCancelPlacing ?? noop} />
        <Button variant="primary" icon="ui.add" label={{ key: "maps.editor.station.add" }} onPress={add} />
      </div>
    </section>
  {:else if placing}
    <section class="card placing" data-placing aria-labelledby="station-place-title">
      <Text msg={{ key: "maps.editor.station.placeTitle" }} role="headline" as="h3" id="station-place-title" />
      <Text msg={{ key: "maps.editor.station.placeHelp" }} role="footnote" tone="secondary" />
      <div class="row end">
        <Button variant="tertiary" label={{ key: "maps.editor.cancel" }} onPress={onCancelPlacing ?? noop} />
      </div>
    </section>
  {:else if station !== undefined}
    <section class="card" data-station-detail={station.id} aria-labelledby="station-detail-title">
      <div class="start">
        <Button
          variant="ghost"
          icon="nav.back"
          label={{ key: "maps.editor.station.back" }}
          onPress={() => onSelect?.(undefined)}
        />
      </div>
      <div class="detail-head">
        <span class="mark"><MapSymbol symbol={{ kind: "station", state: station.state === "excluded" ? "eliminated" : "selected" }} /></span>
        <Text msg={userText(station.name)} role="headline" as="h3" id="station-detail-title" maxLines={2} />
      </div>
      {#if station.issue !== undefined}
        <Banner tone={station.issue.severity === "error" ? "danger" : "warning"} title={station.issue.text} />
      {/if}
      <TextField
        label={{ key: "maps.editor.station.name" }}
        value={name}
        maxlength={200}
        supportingText={{ key: "maps.editor.station.length", params: { count: nameLength(trimmed, messages.locale) } }}
        error={trimmed === "" ? { key: "maps.editor.station.nameNeeded" } : undefined}
        onInput={(v) => (name = v)}
        onSubmit={() => {
          if (trimmed !== "" && trimmed !== station.name) onRename?.(station.id, trimmed);
        }}
      />
      <div class="row">
        <Button
          variant="secondary"
          label={{ key: "maps.editor.station.rename" }}
          disabled={trimmed === "" || trimmed === station.name}
          onPress={() => onRename?.(station.id, trimmed)}
        />
      </div>
      <Switch
        label={{ key: "maps.editor.station.included" }}
        description={{ key: "maps.editor.station.includedHelp" }}
        checked={station.state !== "excluded"}
        onChange={(checked) => onInclude?.(station.id, checked, checked ? undefined : reason)}
      />
      {#if station.state === "excluded"}
        <Select
          label={{ key: "maps.editor.station.reason" }}
          options={EXCLUDE_REASONS.map((r) => ({ value: r, label: { key: `maps.editor.station.reasons.${r}` } }))}
          value={station.reason ?? reason}
          onChange={(v) => {
            reason = v as ExcludeReason;
            onInclude?.(station.id, false, reason);
          }}
        />
      {/if}
      {#if duplicates.length > 0}
        <div class="merge" data-merge>
          <Text msg={{ key: "maps.editor.station.duplicatesTitle" }} role="bodyStrong" as="h4" />
          <Text msg={{ key: "maps.editor.station.duplicatesHelp" }} role="footnote" tone="secondary" />
          {#each duplicates as d (d.id)}
            <Checkbox
              label={userText(d.name)}
              description={meta(d)}
              checked={picked.has(d.id)}
              onChange={(checked) => onPick?.(d.id, checked)}
            />
          {/each}
          <div class="row">
          <Button
            variant="primary"
            icon="map.merge"
            label={{ key: "maps.editor.station.merge", params: { count: picked.size + 1 } }}
            disabled={picked.size === 0}
            disabledReason={{ key: "maps.editor.station.mergeNeeds" }}
            onPress={() => onMerge?.(station.id, [...picked])}
          />
          </div>
        </div>
      {/if}
    </section>
  {:else}
    <div class="list-head">
      <SearchField
        label={{ key: "maps.editor.station.search" }}
        placeholder={{ key: "maps.editor.station.searchPlaceholder" }}
        value={query}
        onInput={(q) => onQuery?.(q)}
        onSubmit={(q) => onQuery?.(q)}
      />
      <SegmentedControl
        label={{ key: "maps.editor.station.filter" }}
        size="sm"
        value={filter}
        options={(["all", "included", "excluded", "issues"] as const).map((f) => ({
          value: f,
          label: { key: `maps.editor.station.filters.${f}`, params: { count: counts[f] } },
        }))}
        onChange={(v) => onFilter?.(v as StationFilter)}
      />
      <div class="row">
        <Button variant="secondary" icon="ui.add" label={{ key: "maps.editor.station.addStart" }} onPress={onStartPlacing ?? noop} />
      </div>
    </div>
    {#if matches.length === 0}
      <Text msg={{ key: "maps.editor.station.none" }} role="footnote" tone="secondary" />
    {:else}
      <ul class="stations" aria-label={messages.resolve({ key: "maps.editor.station.listLabel" })}>
        {#each matches.slice(0, LIMIT) as s (s.id)}
          <li class="station" data-station={s.id} data-state={s.state}>
            <Pressable radius="none" iosPress="highlight" onPress={() => onSelect?.(s.id)}>
              <span class="station-face">
                <span class="mark"><MapSymbol symbol={{ kind: "station", state: s.state === "excluded" ? "eliminated" : "default" }} /></span>
                <span class="station-text">
                  <Text msg={userText(s.name)} role="bodyStrong" maxLines={1} />
                  <Text msg={meta(s)} role="footnote" tone="secondary" maxLines={1} />
                </span>
                {#if s.state === "excluded"}
                  <Tag tone="neutral" label={{ key: "maps.editor.station.outTag" }} />
                {/if}
                {#if s.issue !== undefined}
                  <Tag
                    tone={s.issue.severity === "error" ? "danger" : "warning"}
                    icon={s.issue.severity === "error" ? "ui.error" : "ui.warning"}
                    label={s.issue.text}
                  />
                {/if}
              </span>
            </Pressable>
          </li>
        {/each}
      </ul>
      {#if matches.length > LIMIT}
        <Text msg={{ key: "maps.editor.station.more", params: { count: matches.length - LIMIT } }} role="footnote" tone="secondary" />
      {/if}
    {/if}
  {/if}
</div>

<style>
  .station-editor {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
  }

  .placing {
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-warning-container);
    box-shadow: inset 0 0 0 1.5px var(--wp-map-editor-selected);
  }

  .detail-head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .start {
    display: flex;
    justify-content: flex-start;
    margin-block-end: calc(-1 * var(--wp-space-200));
    margin-inline-start: calc(-1 * var(--wp-space-200));
  }

  .mark {
    display: inline-flex;
    flex: none;
    inline-size: 1.75rem;
    block-size: 1.75rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .row.end {
    justify-content: flex-end;
  }

  .modes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .merge {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .list-head {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .stations {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .station {
    display: flex;
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .station > :global(.pressable) {
    flex: 1;
    justify-content: flex-start;
  }

  .station-face {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-100);
    min-inline-size: 0;
    text-align: start;
  }

  .station-text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-inline-size: 0;
  }
</style>
