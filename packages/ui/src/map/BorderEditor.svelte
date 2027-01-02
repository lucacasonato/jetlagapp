<!--
  The border step's panel (04 §5.7 `BorderEditor` tools, 02 §1.3). The map
  does the drawing (`MapEditorLayer`); this holds what goes with it:

  - Draw an area or cut one out. While drawing, the corner count, the area
    so far, Undo corner, Cancel and Done (from three corners). The panel stays
    open while drawing on a wide editor.
  - The border's area, live, in the editor's units, with the recommended range
    of the map's size when there is one.
  - Import a boundary: a field-looking button opens the place search (an OSM
    admin area: "Switzerland", "King County") in a `SearchOverlay`, with the
    results and their kind and area. The panel never lists them: a pick
    previews the place on the map and shows it here, to add or to cut out.
    Only when the screen can search (`onSearch`).
  - The parts the border is made of, in order: select one, turn an added part
    into a cut-out and back, delete it.
  - The corners of the selected part, the list alternative to the handles on
    the map: select, insert one after, remove (a part keeps three).

  Everything is reported through callbacks; the screen changes the draft.
-->
<script lang="ts">
  import { areaM2, borderResult, MIN_RING_POINTS } from "@jetlag/map";
  import { areaMessage, unitsOf } from "./area.ts";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import Disclosure from "../containers/Disclosure.svelte";
  import SearchOverlay from "../overlays/SearchOverlay.svelte";
  import Icon from "../foundations/Icon.svelte";
  import SplitRow from "../foundations/SplitRow.svelte";
  import Text from "../foundations/Text.svelte";
  import SearchTrigger from "../inputs/SearchTrigger.svelte";
  import Menu from "../overlays/Menu.svelte";
  import LiveRegion from "../a11y/LiveRegion.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { type MsgRef, userText } from "../msg.ts";
  import type {
    BorderPartMode,
    BorderPartView,
    BoundaryResult,
    BoundarySearchState,
  } from "./map-editor.ts";

  interface Props {
    parts: readonly BorderPartView[];
    selectedPart?: string | undefined;
    selectedVertex?: number | undefined;
    /** Corners placed so far, while drawing; `undefined` when not drawing. */
    drawing?: {
      readonly mode: BorderPartMode;
      readonly corners: number;
      /** The area of the corners placed so far, in square metres. */
      readonly areaM2?: number | undefined;
    } | undefined;
    /** The recommended area of the map's size, in square metres. */
    recommendedM2?: readonly [number, number] | undefined;
    query?: string;
    searchState?: BoundarySearchState;
    results?: readonly BoundaryResult[];
    /** The result shown on the map. */
    previewed?: string | undefined;
    onDraw?: ((mode: BorderPartMode) => void) | undefined;
    onUndoCorner?: (() => void) | undefined;
    onCancelDrawing?: (() => void) | undefined;
    onFinishDrawing?: (() => void) | undefined;
    onSearch?: ((query: string) => void) | undefined;
    onPreview?: ((id: string | undefined) => void) | undefined;
    onImport?: ((id: string, mode: BorderPartMode) => void) | undefined;
    onSelectPart?: ((id: string | undefined) => void) | undefined;
    onSetMode?: ((id: string, mode: BorderPartMode) => void) | undefined;
    onDeletePart?: ((id: string) => void) | undefined;
    onSelectVertex?: ((index: number | undefined) => void) | undefined;
    onInsertVertex?: ((partId: string, after: number) => void) | undefined;
    onRemoveVertex?: ((partId: string, index: number) => void) | undefined;
  }

  const {
    parts,
    selectedPart,
    selectedVertex,
    drawing,
    recommendedM2,
    query = "",
    searchState = "idle",
    results = [],
    previewed,
    onDraw,
    onUndoCorner,
    onCancelDrawing,
    onFinishDrawing,
    onSearch,
    onPreview,
    onImport,
    onSelectPart,
    onSetMode,
    onDeletePart,
    onSelectVertex,
    onInsertVertex,
    onRemoveVertex,
  }: Props = $props();

  const messages = getMessagesContext();
  const noop = (): void => {};

  // The viewer's units (the account's preference, else the device's).
  const units = $derived(unitsOf(messages.formatContext));
  const imperial = $derived(units === "imperial");
  const SQ_MI = 2_589_988.11;
  function area(m2: number): MsgRef {
    return areaMessage(m2, units);
  }
  function range(r: readonly [number, number]): MsgRef {
    const k = imperial ? SQ_MI : 1_000_000;
    return {
      key: imperial ? "maps.editor.area.rangeSqMi" : "maps.editor.area.rangeKm2",
      params: { min: Math.round(r[0] / k), max: Math.round(r[1] / k) },
    };
  }

  const total = $derived(areaM2(borderResult(parts)));
  const fits = $derived(
    recommendedM2 === undefined || (total >= recommendedM2[0] && total <= recommendedM2[1]),
  );

  /** "Area 2", "Cut-out 1", or an imported boundary's name. */
  function partName(part: BorderPartView): MsgRef | ReturnType<typeof userText> {
    if (part.name !== undefined) return userText(part.name);
    const same = parts.filter((p) => p.mode === part.mode && p.name === undefined);
    return { key: `maps.editor.border.partName.${part.mode}`, params: { number: same.indexOf(part) + 1 } };
  }

  const part = $derived(parts.find((p) => p.id === selectedPart));

  // The "More" menu of a part: make it a cut-out or an area, delete it.
  let menuFor = $state<string>();
  const menuAnchors = $state<Record<string, HTMLButtonElement | undefined>>({});
  const menuPart = $derived(parts.find((p) => p.id === menuFor));

  /** Degrees as the list shows them: five decimals, about a metre. */
  // The place search runs in an overlay; the panel keeps the place it found.
  // What is typed there is only what the field shows: the screen gets the
  // query when it is searched for.
  let searching = $state(false);
  let typed = $state("");
  const shown = $derived(results.find((r) => r.id === previewed));

  /** "Country · 41,285 km²", and where it is when two share a name. */
  function meta(r: BoundaryResult): MsgRef {
    const level = messages.resolve(r.level);
    const size = messages.resolve(area(r.areaM2));
    return r.context === undefined
      ? { key: "maps.editor.border.resultMeta", params: { level, area: size } }
      : { key: "maps.editor.border.resultMetaIn", params: { level, area: size, place: r.context } };
  }

  function where(p: readonly [number, number]): MsgRef {
    return { key: "maps.editor.border.cornerAt", params: { lat: p[1], lon: p[0] } };
  }
</script>

<div class="border-editor" data-border-editor>
  <section class="section" aria-labelledby="border-draw">
    <Text msg={{ key: "maps.editor.border.drawTitle" }} role="headline" as="h3" id="border-draw" />
    {#if drawing === undefined}
      <Text msg={{ key: "maps.editor.border.drawHelp" }} role="footnote" tone="secondary" />
      <div class="row">
        <Button
          variant="secondary"
          icon="map.area"
          label={{ key: "maps.editor.border.drawAdd" }}
          onPress={() => onDraw?.("add")}
        />
        <Button
          variant="secondary"
          icon="map.subtract"
          label={{ key: "maps.editor.border.drawSubtract" }}
          onPress={() => onDraw?.("subtract")}
        />
      </div>
    {:else}
      <div class="drawing" data-drawing={drawing.mode}>
        <LiveRegion>
          <Text
            msg={{ key: `maps.editor.border.drawing.${drawing.mode}`, params: { count: drawing.corners } }}
            role="bodyStrong"
          />
        </LiveRegion>
        {#if drawing.areaM2 !== undefined && drawing.areaM2 > 0}
          <span data-drawing-area={Math.round(drawing.areaM2)}>
            <Text
              msg={{ key: "maps.editor.border.drawingArea", params: { area: messages.resolve(area(drawing.areaM2)) } }}
              role="callout"
              numeric
            />
          </span>
        {/if}
        <Text msg={{ key: "maps.editor.border.drawingHelp" }} role="footnote" tone="secondary" />
        <div class="row">
          <IconButton
            variant="outlined"
            icon="ui.undo"
            label={{ key: "maps.editor.border.undoCorner" }}
            disabled={drawing.corners === 0}
            onPress={onUndoCorner ?? noop}
          />
          <Button variant="tertiary" label={{ key: "maps.editor.cancel" }} onPress={onCancelDrawing ?? noop} />
          <Button
            variant="primary"
            icon="ui.check"
            label={{ key: "maps.editor.border.finish" }}
            disabled={drawing.corners < MIN_RING_POINTS}
            disabledReason={{ key: "maps.editor.border.finishNeeds" }}
            onPress={onFinishDrawing ?? noop}
          />
        </div>
      </div>
    {/if}
  </section>

  <section class="section area" aria-labelledby="border-area" data-area={Math.round(total)}>
    <Text msg={{ key: "maps.editor.area.title" }} role="label" tone="secondary" as="h3" id="border-area" />
    {#if total > 0}
      <Text msg={area(total)} role="title3" numeric />
    {:else}
      <Text msg={{ key: "maps.editor.area.none" }} role="body" tone="secondary" />
    {/if}
    {#if recommendedM2 !== undefined}
      <span class="fit" data-fits={fits}>
        <Icon name={fits ? "ui.success" : "ui.warning"} size="sm" />
        <Text
          msg={{ key: fits ? "maps.editor.area.fits" : "maps.editor.area.outside", params: { range: messages.resolve(range(recommendedM2)) } }}
          role="footnote"
          tone="inherit"
        />
      </span>
    {/if}
  </section>

  {#if onSearch !== undefined}
  <section class="section" aria-labelledby="border-import">
    <Text msg={{ key: "maps.editor.border.importTitle" }} role="headline" as="h3" id="border-import" />
    <SearchTrigger
      label={{ key: "maps.editor.border.search" }}
      placeholder={{ key: "maps.editor.border.searchPlaceholder" }}
      value={query === "" ? undefined : userText(query)}
      onPress={() => {
        typed = query;
        searching = true;
      }}
    />
    <!-- The place on the map, picked in the search (or the first found). -->
    {#if shown !== undefined}
      <ul class="results" aria-label={messages.resolve({ key: "maps.editor.border.results" })}>
        <li class="result" data-result={shown.id} data-previewed>
          <span class="result-text">
            <Text msg={userText(shown.name)} role="bodyStrong" maxLines={1} />
            <Text msg={meta(shown)} role="footnote" tone="secondary" maxLines={2} />
          </span>
          <span class="result-actions">
            <Button
              variant="secondary"
              size="md"
              label={{ key: "maps.editor.border.add" }}
              onPress={() => onImport?.(shown.id, "add")}
            />
            <IconButton
              variant="outlined"
              icon="map.subtract"
              label={{ key: "maps.editor.border.subtractNamed", params: { name: shown.name } }}
              onPress={() => onImport?.(shown.id, "subtract")}
            />
          </span>
        </li>
      </ul>
    {/if}
  </section>
  <SearchOverlay
    bind:open={searching}
    label={{ key: "maps.editor.border.search" }}
    placeholder={{ key: "maps.editor.border.searchPlaceholder" }}
    query={typed}
    onQuery={(q) => (typed = q)}
    results={typed.trim() === query.trim() && searchState === "done"
      ? results.map((r) => ({
        id: r.id,
        label: userText(r.name),
        detail: meta(r),
        icon: "map.boundary" as const,
        selected: r.id === previewed,
      }))
      : []}
    status={searchState === "searching" ? "loading" : searchState === "error" ? "error" : "ready"}
    error={{ key: "maps.editor.border.searchError" }}
    onRetry={() => onSearch?.(typed)}
    empty={searchState === "done" && typed.trim() === query.trim()
      ? { key: "maps.editor.border.noResults", params: { query } }
      : undefined}
    hint={{ key: "maps.editor.border.searchHint" }}
    onSubmit={(q) => onSearch?.(q)}
    submitLabel={typed.trim() === query.trim() && searchState === "done"
      ? undefined
      : { key: "maps.editor.border.searchFor", params: { query: typed.trim() } }}
    onPick={(id) => onPreview?.(id)}
  />
  {/if}

  <section class="section" aria-labelledby="border-parts">
    <Text msg={{ key: "maps.editor.border.partsTitle", params: { count: parts.length } }} role="headline" as="h3" id="border-parts" />
    {#if parts.length === 0}
      <Text msg={{ key: "maps.editor.border.noParts" }} role="footnote" tone="secondary" />
    {:else}
      <ul class="parts">
        {#each parts as p (p.id)}
          {const selected = $derived(p.id === selectedPart)}
          <li class="part" data-part={p.id} data-mode={p.mode} data-selected={selected || undefined}>
            <SplitRow
              pressed={selected}
              onPress={() => onSelectPart?.(selected ? undefined : p.id)}
            >
              <span class="part-face">
                <span class="part-icon" data-mode={p.mode}><Icon name={p.mode === "add" ? "map.area" : "map.subtract"} /></span>
                <span class="part-text">
                  <Text msg={partName(p)} role="bodyStrong" maxLines={1} />
                  <Text
                    msg={{ key: `maps.editor.border.partMeta.${p.mode}`, params: { count: p.ring.length } }}
                    role="footnote"
                    tone="secondary"
                  />
                </span>
              </span>
              {#snippet actions()}
                <IconButton
                  icon="ui.more"
                  label={{ key: "maps.editor.border.partActions", params: { name: messages.resolve(partName(p)) } }}
                  onPress={(): void => {
                    menuFor = p.id;
                  }}
                  bind:element={menuAnchors[p.id]}
                />
              {/snippet}
            </SplitRow>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if menuPart !== undefined}
    <Menu
      open
      anchor={menuAnchors[menuPart.id]}
      label={{ key: "maps.editor.border.partActions", params: { name: messages.resolve(partName(menuPart)) } }}
      items={[
        menuPart.mode === "add"
          ? { id: "subtract", label: { key: "maps.editor.border.toSubtract" }, icon: "map.subtract" }
          : { id: "add", label: { key: "maps.editor.border.toAdd" }, icon: "map.area" },
        { kind: "divider" },
        { id: "delete", label: { key: "maps.editor.border.deletePart" }, icon: "feed.trash", destructive: true },
      ]}
      onSelect={(id) => {
        const target = menuPart;
        menuFor = undefined;
        if (target === undefined) return;
        if (id === "delete") onDeletePart?.(target.id);
        else onSetMode?.(target.id, id === "add" ? "add" : "subtract");
      }}
      onDismiss={() => (menuFor = undefined)}
    />
  {/if}

  {#if part !== undefined}
    <section class="section" data-corners={part.id}>
      <Disclosure
        title={{ key: "maps.editor.border.cornersTitle", params: { name: messages.resolve(partName(part)), count: part.ring.length } }}
        level={3}
        expanded={selectedVertex !== undefined}
      >
        <Text msg={{ key: "maps.editor.border.keyboardHelp" }} role="footnote" tone="secondary" />
        <ol class="corners">
          {#each part.ring as at, i (i)}
            {const selected = $derived(i === selectedVertex)}
            <li class="corner" data-corner={i} data-selected={selected || undefined}>
              <SplitRow
                pressed={selected}
                radius="sm"
                onPress={() => onSelectVertex?.(selected ? undefined : i)}
              >
                <span class="corner-face">
                  <Text msg={{ key: "maps.editor.border.corner", params: { index: i + 1 } }} role="label" />
                  <Text msg={where(at)} role="footnote" tone="secondary" numeric />
                </span>
                {#snippet actions()}
                  <IconButton
                    icon="ui.add"
                    label={{ key: "maps.editor.border.insertAfter", params: { index: i + 1 } }}
                    onPress={() => onInsertVertex?.(part.id, i)}
                  />
                  <IconButton
                    icon="ui.close"
                    label={{ key: "maps.editor.border.removeCorner", params: { index: i + 1 } }}
                    disabled={part.ring.length <= MIN_RING_POINTS}
                    disabledReason={{ key: "maps.editor.border.cornerMinimum" }}
                    onPress={() => onRemoveVertex?.(part.id, i)}
                  />
                {/snippet}
              </SplitRow>
            </li>
          {/each}
        </ol>
      </Disclosure>
    </section>
  {/if}
</div>

<style>
  .border-editor {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .drawing {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-warning-container);
    box-shadow: inset 0 0 0 1.5px var(--wp-map-editor-selected);
  }

  .area {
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

  .results,
  .parts,
  .corners {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .result {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .result[data-previewed] {
    box-shadow: inset 0 0 0 2px var(--wp-map-editor-preview);
  }

  .result-text {
    display: flex;
    flex: 1 1 10rem;
    flex-direction: column;
    min-inline-size: 0;
  }

  .result-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-100);
  }

  /* The row is one surface (`SplitRow`): its fill, its hover and the selected
     edge are the row's, under the menu button. The edge marks the selected
     part and corner, not a tint on half of it. */
  .part {
    --wp-row-bg: var(--wp-sys-surface-sunken);
    --wp-row-edge: var(--wp-map-editor-selected);
  }

  .part,
  .corner {
    --wp-state-selected: 0;
  }

  .part-face {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    min-inline-size: 0;
    text-align: start;
  }

  .part-icon {
    display: inline-flex;
    color: var(--wp-map-editor-edge);
  }

  .part-icon[data-mode="subtract"] {
    color: var(--wp-map-editor-subtract);
  }

  .part-text,
  .corner-face {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .corner-face {
    padding: var(--wp-space-100) var(--wp-space-200);
    text-align: start;
  }

  .corner[data-selected] .corner-face {
    border-inline-start: 3px solid var(--wp-map-editor-selected);
  }
</style>
