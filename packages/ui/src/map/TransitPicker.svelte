<!--
  The transit step (04 §5.7 `TransitSourcePicker`, 02 §1.5): the transit
  systems found in the map's area (GTFS feeds, OSM networks, stations added by
  hand) and their lines, each with its operator's colour and mode.

  - A summary: how many stations the selection gives, against the map size's
    recommended range when there is one.
  - The mode filter, as chips: a mode that is off takes its lines out of every
    system (they stay listed, greyed, with the reason).
  - Per system a checkbox for all its lines (mixed when some are in), where it
    comes from, and a warning when its feed is old; per line a checkbox with
    the line's colour and mode and how many stations it serves.
  - A line's "Show on map" toggle highlights its stations on the map
    (`onHighlight`): the screen rings them in the line's colour through
    `MapEditorLayer`. One line at a time; pressing it again clears it.

  States: loading (placeholders), error (with Try again), none found, ready.
-->
<script lang="ts">
  import { TRANSIT_MODES, type TransitMode } from "@jetlag/map";
  import IconButton from "../actions/IconButton.svelte";
  import Chip from "../display/Chip.svelte";
  import Skeleton from "../display/Skeleton.svelte";
  import Tag from "../display/Tag.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import ErrorState from "../feedback/ErrorState.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { userText } from "../msg.ts";
  import MapSymbol from "./MapSymbol.svelte";
  import type { TransitSystemView } from "./map-editor.ts";

  interface Props {
    systems: readonly TransitSystemView[];
    /** The modes that are on. */
    modes: readonly TransitMode[];
    state?: "loading" | "ready" | "error";
    /** Stations the selection gives. */
    stationCount?: number | undefined;
    /** The recommended station count of the map's size. */
    recommended?: readonly [number, number] | undefined;
    /** The line whose stations are highlighted on the map. */
    highlighted?: string | undefined;
    onMode?: ((mode: TransitMode, on: boolean) => void) | undefined;
    onSystem?: ((systemId: string, included: boolean) => void) | undefined;
    /** Without it the lines are listed as text: the screen cannot leave out one line. */
    onLine?: ((systemId: string, lineId: string, included: boolean) => void) | undefined;
    onHighlight?: ((lineId: string | undefined) => void) | undefined;
    onRetry?: (() => void) | undefined;
  }

  const {
    systems,
    modes,
    state = "ready",
    stationCount,
    recommended,
    highlighted,
    onMode,
    onSystem,
    onLine,
    onHighlight,
    onRetry,
  }: Props = $props();

  const messages = getMessagesContext();

  /** The modes any system has, in the catalog's order. */
  const present = $derived(
    TRANSIT_MODES.filter((m) => systems.some((s) => s.lines.some((l) => l.mode === m))),
  );
  const on = $derived(new Set(modes));
  const lineCount = $derived(
    systems.reduce((n, s) => n + s.lines.filter((l) => l.included && on.has(l.mode)).length, 0),
  );
  const fits = $derived(
    recommended === undefined || stationCount === undefined ||
      (stationCount >= recommended[0] && stationCount <= recommended[1]),
  );
</script>

<div class="transit-picker" data-transit-picker data-state={state}>
  {#if state === "loading"}
    <Skeleton shape="text" lines={2} label={{ key: "maps.editor.transit.loading" }} />
    <Skeleton shape="card" />
    <Skeleton shape="card" />
  {:else if state === "error"}
    <ErrorState
      title={{ key: "maps.editor.transit.error.title" }}
      body={{ key: "maps.editor.transit.error.body" }}
      {onRetry}
      level={3}
    />
  {:else if systems.length === 0}
    <EmptyState
      icon="map.station"
      title={{ key: "maps.editor.transit.empty.title" }}
      body={{ key: "maps.editor.transit.empty.body" }}
      level={3}
    />
  {:else}
    <div class="summary" data-station-count={stationCount}>
      {#if stationCount !== undefined}
        <Text
          msg={{ key: "maps.editor.transit.summary", params: { stations: stationCount, lines: lineCount } }}
          role="headline"
          numeric
        />
      {/if}
      {#if recommended !== undefined}
        <span class="fit" data-fits={fits}>
          <Icon name={fits ? "ui.success" : "ui.warning"} size="sm" />
          <Text
            msg={{ key: fits ? "maps.editor.transit.fits" : "maps.editor.transit.outside", params: { min: recommended[0], max: recommended[1] } }}
            role="footnote"
            tone="inherit"
          />
        </span>
      {/if}
    </div>

    <div class="modes" role="group" aria-label={messages.resolve({ key: "maps.editor.transit.modes" })}>
      {#each present as mode (mode)}
        <Chip
          variant="filter"
          label={{ key: `maps.editor.mode.${mode}` }}
          selected={on.has(mode)}
          onPress={() => onMode?.(mode, !on.has(mode))}
        />
      {/each}
    </div>

    {#each systems as system (system.id)}
      {const usable = $derived(system.lines.filter((l) => on.has(l.mode)))}
      {const included = $derived(usable.filter((l) => l.included).length)}
      <section class="system" data-system={system.id} aria-labelledby={`system-${system.id}`}>
        <div class="system-head">
          <div class="system-check" id={`system-${system.id}`}>
            <Checkbox
              label={userText(system.name)}
              description={{ key: `maps.editor.transit.source.${system.source}`, params: { included, count: usable.length } }}
              checked={usable.length > 0 && included === usable.length}
              indeterminate={included > 0 && included < usable.length}
              disabled={usable.length === 0}
              onChange={(checked) => onSystem?.(system.id, checked)}
            />
          </div>
          {#if system.stale}
            <Tag tone="warning" icon="ui.warning" label={{ key: "maps.editor.transit.stale" }} />
          {/if}
        </div>
        <ul class="lines">
          {#each system.lines as line (line.id)}
            {const modeOn = $derived(on.has(line.mode))}
            {const lit = $derived(line.id === highlighted)}
            <li
              class="line"
              data-line={line.id}
              data-highlighted={lit || undefined}
              data-mode-off={!modeOn || undefined}
            >
              <span class="swatch"><MapSymbol symbol={{ kind: "line", mode: line.mode, color: line.colour }} /></span>
              <span class="line-check">
                {#if onLine === undefined}
                  <!-- No per-line choice here: the line as text, dimmed only when its mode is off. -->
                  <span class="line-text" data-off={!modeOn || undefined}>
                    <Text msg={userText(line.name)} role="body" tone="inherit" />
                    <Text
                      msg={modeOn
                        ? { key: "maps.editor.transit.lineMeta", params: { mode: messages.resolve({ key: `maps.editor.mode.${line.mode}` }), count: line.stationCount } }
                        : { key: "maps.editor.transit.modeOff", params: { mode: messages.resolve({ key: `maps.editor.mode.${line.mode}` }) } }}
                      role="footnote"
                      tone="secondary"
                    />
                  </span>
                {:else}
                  <Checkbox
                    label={userText(line.name)}
                    description={modeOn
                      ? { key: "maps.editor.transit.lineMeta", params: { mode: messages.resolve({ key: `maps.editor.mode.${line.mode}` }), count: line.stationCount } }
                      : { key: "maps.editor.transit.modeOff", params: { mode: messages.resolve({ key: `maps.editor.mode.${line.mode}` }) } }}
                    checked={modeOn && line.included}
                    disabled={!modeOn}
                    onChange={(checked) => onLine?.(system.id, line.id, checked)}
                  />
                {/if}
              </span>
              <IconButton
                icon="game.eye"
                label={{ key: "maps.editor.transit.showLine", params: { line: line.name } }}
                selected={lit}
                disabled={!modeOn}
                onPress={() => onHighlight?.(lit ? undefined : line.id)}
              />
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>

<style>
  .transit-picker {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
  }

  .fit {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-status-success-fg);
  }

  .fit[data-fits="false"] {
    color: var(--wp-sys-status-warning-fg);
  }

  .modes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .system {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    padding: var(--wp-space-200);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .system-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-100);
  }

  .system-check {
    flex: 1 1 12rem;
    min-inline-size: 0;
  }

  .lines {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    padding-inline-start: var(--wp-space-300);
    list-style: none;
  }

  .line {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    border-radius: var(--wp-radius-sm);
  }

  .line[data-highlighted] {
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 3px 0 0 var(--wp-sys-focus-ring);
  }

  .line[data-mode-off] .swatch {
    opacity: 0.4;
  }

  .swatch {
    display: inline-flex;
    flex: none;
    inline-size: 2rem;
    block-size: 2rem;
  }

  .line-check {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .line-text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
    padding-block: var(--wp-space-100);
    color: var(--wp-sys-text-primary);
  }

  .line-text[data-off] {
    color: var(--wp-sys-text-secondary);
  }
</style>
