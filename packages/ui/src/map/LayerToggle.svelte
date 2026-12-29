<!--
  Which layers the map shows (04 §5.7). A list of checkboxes in groups
  (stations, players, hiding zones, transit, places, divisions, boundaries),
  each with its symbol and how many the map has. Groups with several layers
  have a "Show all" or "Hide all" button.

  Phone looks open it as a sheet. On the web it is a popover pointing at the
  layers button, and a narrow window makes that a sheet as well. The list
  decides nothing about who may see what: a layer that is not for this viewer
  is not in `groups` (D6).
-->
<script lang="ts">
  import type { LayerGroup, MapLayerId } from "@jetlag/map";
  import { layerMessageKey } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import { useHaptics } from "../context/haptics.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import Popover from "../overlays/Popover.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import { layerSymbol } from "./layer-symbols.ts";
  import MapSymbol from "./MapSymbol.svelte";

  interface Props {
    groups: readonly LayerGroup[];
    /** The layers that are on. */
    values: ReadonlySet<MapLayerId>;
    onChange: (id: MapLayerId, on: boolean) => void;
    onGroup?: ((ids: readonly MapLayerId[], on: boolean) => void) | undefined;
    open?: boolean;
    /** The element the web popover points at. */
    anchor?: HTMLElement | undefined;
    /** Show the list in place, with no sheet or popover around it. */
    inline?: boolean;
  }

  let {
    groups,
    values,
    onChange,
    onGroup,
    open = $bindable(false),
    anchor,
    inline = false,
  }: Props = $props();

  const look = useLook();
  const haptics = useHaptics();
  const uid = $props.id();
  const title = { key: "maps.layerToggle.title" } as const;

  function groupAll(group: LayerGroup): boolean {
    return group.items.every((item) => values.has(item.id));
  }

  function toggleGroup(group: LayerGroup): void {
    const on = !groupAll(group);
    const ids = group.items.map((item) => item.id);
    haptics.selection();
    if (onGroup !== undefined) onGroup(ids, on);
    else for (const id of ids) onChange(id, on);
  }
</script>

{#snippet list()}
  <div class="list">
    {#if groups.length === 0}
      <Text msg={{ key: "maps.layerToggle.empty" }} role="callout" tone="secondary" />
    {/if}
    {#each groups as group (group.id)}
      <section class="group" aria-labelledby="{uid}-{group.id}">
        <div class="group-head">
          <Text id="{uid}-{group.id}" msg={{ key: `maps.layer.group.${group.id}` }} role="bodyStrong" as="h3" />
          {#if group.items.length > 2}
            <Button
              variant="ghost"
              label={{ key: groupAll(group) ? "maps.layerToggle.hideGroup" : "maps.layerToggle.showGroup" }}
              onPress={() => toggleGroup(group)}
            />
          {/if}
        </div>
        <ul class="rows">
          {#each group.items as item (item.id)}
            <li class="row" data-look={look.value}>
              <!-- iOS: the symbol leads, as a settings icon, and the check mark
                   ends the row. Android and web: the checkbox leads and the
                   symbol ends the row as its key, so a row has one leading
                   control. -->
              {#if look.value === "ios"}
                <span class="symbol"><MapSymbol symbol={layerSymbol(item.id)} /></span>
              {/if}
              <span class="check">
                <Checkbox
                  label={{ key: layerMessageKey(item.id) }}
                  description={item.count === undefined
                    ? undefined
                    : { key: "maps.layerToggle.count", params: { count: item.count } }}
                  checked={values.has(item.id)}
                  inList={look.value === "ios"}
                  onChange={(checked) => {
                    haptics.selection();
                    onChange(item.id, checked);
                  }}
                />
              </span>
              {#if look.value !== "ios"}
                <span class="symbol"><MapSymbol symbol={layerSymbol(item.id)} /></span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{/snippet}

{#if inline}
  {@render list()}
{:else if look.value === "web"}
  <Popover bind:open {anchor} {title} placement="bottom-end">
    {@render list()}
  </Popover>
{:else}
  <Sheet bind:open {title} size="large">
    {@render list()}
  </Sheet>
{/if}

<style>
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-inline-size: min(20rem, 100%);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
  }

  .rows {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .check {
    flex: 1;
    min-inline-size: 0;
  }

  .symbol {
    display: inline-flex;
    flex: none;
  }

  .symbol :global(.symbol) {
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
  }
</style>
