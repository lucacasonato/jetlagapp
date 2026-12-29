<!--
  The seekers' notes on the map, as a list in the Game tab (02 §4.6): the text
  alternative to the drawing, with what each "rule out" area and station mark
  does to the map, each switchable. A press on a note shows it on the map. A
  view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    AnnotationList,
    type AnnotationInput,
    describeAnnotation,
    Disclosure,
    Heading,
    Stack,
    Switch,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    annotations: readonly AnnotationInput[];
    selected: string | undefined;
    /** Notes the server has not confirmed yet. */
    pending: number;
    /** The notes that act on the map, and whether each is on. */
    rules: readonly { annotationId: string; enabled: boolean }[];
    stationName: (id: string) => string | undefined;
    /** A note was pressed: show it on the map. */
    onShow: (id: string) => void;
    onEdit: (id: string) => void;
    onDelete: (id: string) => void;
    onToggle: (annotationId: string) => void;
  }

  const {
    annotations,
    selected,
    pending,
    rules,
    stationName,
    onShow,
    onEdit,
    onDelete,
    onToggle,
  }: Props = $props();

  let expanded = $state(false);
  const byId = $derived(new Map(annotations.map((a) => [a.id, a])));
</script>

<div data-testid="map-notes" data-count={annotations.length} data-pending={pending}>
  <Disclosure
    title={ref("game.notes.title", { count: annotations.length })}
    level={3}
    bind:expanded
  >
    <Stack gap="400">
      {#if pending > 0}
        <Text msg={ref("game.notes.pending", { count: pending })} role="footnote" tone="secondary" />
      {/if}
      <AnnotationList
        {annotations}
        {selected}
        {stationName}
        onSelect={(id) => {
          if (id !== undefined) onShow(id);
        }}
        {onEdit}
        {onDelete}
      />
      <Stack gap="100" role="group">
        <Heading msg={ref("game.notes.rules.title")} level={4} />
        <Text msg={ref("game.notes.rules.body")} role="callout" tone="secondary" />
      </Stack>
      <div class="rules" data-testid="manual-constraints">
        {#if rules.length === 0}
          <Text msg={ref("game.notes.rules.empty")} role="footnote" tone="secondary" />
        {:else}
          {#each rules as rule (rule.annotationId)}
            {const note = $derived(byId.get(rule.annotationId))}
            {#if note !== undefined}
              <div data-constraint={rule.annotationId} data-enabled={rule.enabled}>
                <Switch
                  label={describeAnnotation(note, stationName)}
                  checked={rule.enabled}
                  onChange={() => onToggle(rule.annotationId)}
                />
              </div>
            {/if}
          {/each}
        {/if}
      </div>
    </Stack>
  </Disclosure>
</div>

<style>
  .rules {
    display: flex;
    flex-direction: column;
  }
</style>
