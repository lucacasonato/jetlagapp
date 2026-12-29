<!--
  The exclusions step's panel (02 §1.4): zones nobody should enter, drawn on
  the map like the border's parts (`MapEditorLayer` draws them as cut-outs,
  hatched red). This holds what goes with it:

  - The rule, then Draw a zone. While drawing: the corner count, Undo corner,
    Cancel and Finish (from three corners).
  - The zones in order, each with its area and a label the author may give it
    ("Construction site"), and Delete. Selecting one selects it on the map.

  Everything is reported through callbacks; the screen changes the draft.
-->
<script lang="ts">
  import { areaM2, borderResult, MIN_RING_POINTS, type Position } from "@jetlag/map";
  import { localeUnits } from "@jetlag/i18n";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import TextField from "../inputs/TextField.svelte";
  import LiveRegion from "../a11y/LiveRegion.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { MsgRef } from "../msg.ts";
  import type { ExclusionView } from "./map-editor.ts";

  interface Props {
    zones: readonly ExclusionView[];
    selected?: string | undefined;
    /** Corners placed so far, while drawing; `undefined` when not drawing. */
    drawing?: { readonly corners: number } | undefined;
    onDraw?: (() => void) | undefined;
    onUndoCorner?: (() => void) | undefined;
    onCancelDrawing?: (() => void) | undefined;
    onFinishDrawing?: (() => void) | undefined;
    onSelect?: ((id: string | undefined) => void) | undefined;
    onLabel?: ((id: string, label: string) => void) | undefined;
    onDelete?: ((id: string) => void) | undefined;
  }

  const {
    zones,
    selected,
    drawing,
    onDraw,
    onUndoCorner,
    onCancelDrawing,
    onFinishDrawing,
    onSelect,
    onLabel,
    onDelete,
  }: Props = $props();

  const messages = getMessagesContext();
  const noop = (): void => {};
  const imperial = $derived(
    (messages.formatContext.units ?? localeUnits(messages.locale)) === "imperial",
  );
  const SQ_MI = 2_589_988.11;
  function area(ring: readonly Position[]): MsgRef {
    const m2 = areaM2(borderResult([{ id: "z", mode: "add", ring }]));
    // Zones are small: hectares and acres below a square kilometre or mile.
    if (imperial && m2 < SQ_MI) return { key: "maps.editor.area.acres", params: { area: m2 / 4_046.856 } };
    if (!imperial && m2 < 1_000_000) return { key: "maps.editor.area.ha", params: { area: m2 / 10_000 } };
    return imperial
      ? { key: "maps.editor.area.sqMi", params: { area: m2 / SQ_MI } }
      : { key: "maps.editor.area.km2", params: { area: m2 / 1_000_000 } };
  }
  const nameOf = (zone: ExclusionView, i: number): MsgRef =>
    zone.label !== undefined && zone.label !== ""
      ? { key: "maps.editor.exclusions.named", params: { name: zone.label } }
      : { key: "maps.editor.exclusions.zoneName", params: { number: i + 1 } };

  // Labels are typed here and reported when the field is left.
  let labels = $state<Record<string, string>>({});
</script>

<div class="exclusion-editor" data-exclusion-editor>
  <section class="section" aria-labelledby="exclusions-draw">
    <Text msg={{ key: "maps.editor.exclusions.drawTitle" }} role="headline" as="h3" id="exclusions-draw" />
    {#if drawing === undefined}
      <span class="rule">
        <Icon name="ui.info" size="sm" />
        <Text msg={{ key: "maps.editor.exclusions.rule" }} role="footnote" tone="inherit" />
      </span>
      <div class="row">
        <Button
          variant="secondary"
          icon="map.draw"
          label={{ key: "maps.editor.exclusions.draw" }}
          onPress={onDraw ?? noop}
        />
      </div>
    {:else}
      <div class="drawing" data-drawing="exclusion">
        <LiveRegion>
          <Text
            msg={{ key: "maps.editor.exclusions.drawing", params: { count: drawing.corners } }}
            role="bodyStrong"
          />
        </LiveRegion>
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

  <section class="section" aria-labelledby="exclusions-list">
    <Text
      msg={{ key: "maps.editor.exclusions.listTitle", params: { count: zones.length } }}
      role="headline"
      as="h3"
      id="exclusions-list"
    />
    {#if zones.length === 0}
      <Text msg={{ key: "maps.editor.exclusions.none" }} role="footnote" tone="secondary" />
    {:else}
      <ul class="zones">
        {#each zones as zone, i (zone.id)}
          {const isSelected = $derived(zone.id === selected)}
          <li class="zone" data-zone={zone.id} data-selected={isSelected || undefined}>
            <div class="zone-head">
              <Pressable
                pressed={isSelected}
                radius="md"
                iosPress="highlight"
                onPress={() => onSelect?.(isSelected ? undefined : zone.id)}
              >
                <span class="zone-face">
                  <span class="zone-icon"><Icon name="map.subtract" /></span>
                  <span class="zone-text">
                    <Text msg={nameOf(zone, i)} role="bodyStrong" maxLines={1} />
                    <Text msg={area(zone.ring)} role="footnote" tone="secondary" numeric />
                  </span>
                </span>
              </Pressable>
              <IconButton
                icon="feed.trash"
                label={{ key: "maps.editor.exclusions.delete", params: { name: messages.resolve(nameOf(zone, i)) } }}
                onPress={() => onDelete?.(zone.id)}
              />
            </div>
            {#if isSelected}
              <div
                class="zone-label"
                onfocusout={() => {
                  const typed = labels[zone.id];
                  if (typed !== undefined && typed !== (zone.label ?? "")) onLabel?.(zone.id, typed);
                }}
              >
                <TextField
                  label={{ key: "maps.editor.exclusions.label" }}
                  placeholder={{ key: "maps.editor.exclusions.labelPlaceholder" }}
                  value={labels[zone.id] ?? zone.label ?? ""}
                  maxlength={120}
                  onInput={(v) => (labels[zone.id] = v)}
                  onSubmit={(v) => onLabel?.(zone.id, v)}
                />
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .exclusion-editor {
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

  .rule {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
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

  .zones {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .zone {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .zone[data-selected] {
    padding-block-end: var(--wp-space-300);
    box-shadow: inset 0 0 0 2px var(--wp-map-editor-selected);
  }

  .zone-head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-050);
    padding-inline-end: var(--wp-space-100);
  }

  .zone-head > :global(.pressable) {
    flex: 1 1 auto;
    justify-content: flex-start;
  }

  .zone-face {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-300);
    min-inline-size: 0;
    text-align: start;
  }

  .zone-icon {
    display: inline-flex;
    color: var(--wp-map-editor-subtract);
  }

  .zone-text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .zone-label {
    padding-inline: var(--wp-space-300);
  }
</style>
