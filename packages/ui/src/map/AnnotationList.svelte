<!--
  The seekers' annotations as a list (DS-24): the text alternative to the
  drawing on the map, for screen readers and for anyone who would rather
  read. One row per annotation, in the order given, named by a sentence
  ("Pin: meet at the fountain", "Larvotto, cleared", "Line, 450 m long").
  A press selects the annotation on the map (and a second press clears it);
  the screen then moves the map to it (`annotationCamera`);
  Edit and Delete are the row's actions, in its "More actions" menu (and a
  swipe on touch looks), so everything the toolbar offers for a selection is
  here as well. Rows not synced yet say so.

  The screen places it where it lists things: a sheet or a disclosure under
  the map, next to `MapSummary`.
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import List from "../containers/List.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import type { IconName } from "@jetlag/tokens";
  import { type AnnotationInput, describeAnnotation, toolIcon } from "./annotation.ts";

  interface Props {
    annotations: readonly AnnotationInput[];
    selected?: string | undefined;
    /** A station's name by id, for station marks. */
    stationName: (id: string) => string | undefined;
    onSelect?: ((id: string | undefined) => void) | undefined;
    onEdit?: ((id: string) => void) | undefined;
    onDelete?: ((id: string) => void) | undefined;
  }

  const { annotations, selected, stationName, onSelect, onEdit, onDelete }: Props = $props();

  const icon = (a: AnnotationInput): IconName =>
    toolIcon(a.shape.kind);
</script>

<div class="annotations" data-annotation-list>
  {#if annotations.length === 0}
    <Text msg={{ key: "maps.annotation.list.empty" }} role="footnote" tone="secondary" as="p" />
  {:else}
    <List label={{ key: "maps.annotation.list.title" }}>
      {#each annotations as a (a.id)}
        {const isSelected = $derived(a.id === selected)}
        <ListItem
          title={describeAnnotation(a, stationName)}
          subtitle={isSelected
            ? { key: "maps.annotation.list.selected" }
            : a.pending === true
            ? { key: "maps.annotation.list.pending" }
            : undefined}
          chevron={false}
          onPress={() => onSelect?.(isSelected ? undefined : a.id)}
          actions={[
            { label: { key: "maps.annotation.edit" }, onPress: () => onEdit?.(a.id) },
            { label: { key: "maps.annotation.delete" }, variant: "destructive", onPress: () => onDelete?.(a.id) },
          ]}
        >
          {#snippet leading()}
            <span class="mark" data-selected={isSelected || undefined}>
              <Icon name={icon(a)} />
            </span>
          {/snippet}
        </ListItem>
      {/each}
    </List>
  {/if}
</div>

<style>
  /* A well in the seekers' ink, tinted, so it reads on light and dark rows. */
  .mark {
    display: inline-grid;
    place-items: center;
    inline-size: 2.25rem;
    block-size: 2.25rem;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-sys-role-seeker-accent) 16%, var(--wp-sys-surface-raised));
    color: var(--wp-sys-role-seeker-accent);
  }

  .mark[data-selected] {
    background: var(--wp-sys-role-seeker-accent);
    color: var(--wp-sys-role-seeker-on-accent);
  }
</style>
