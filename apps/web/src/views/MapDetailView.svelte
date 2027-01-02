<!--
  A map's page (03 §2.3, M2): what the newest version has, the actions, who
  can see the map, and the version history (02 §1.12). A view: everything
  comes in as props, every press goes out as a callback.

  On a phone the main action (Edit for the owner, Create room otherwise)
  stays at the bottom of the screen; from a wide window the actions sit by
  the title and the versions take a column of their own.
-->
<script lang="ts">
  import {
    areaMessage,
    Banner,
    getMessagesContext,
    Button,
    Divider,
    Heading,
    KeyValue,
    type MapVersionRow,
    MapVersionList,
    type MsgRef,
    Select,
    Text,
    unitsOf,
    userText,
  } from "@jetlag/ui";
  import ConfirmSheet from "./ConfirmSheet.svelte";
  import DangerRow from "./DangerRow.svelte";
  import { removeText } from "./map-remove.ts";

  interface Props {
    title: string;
    description: string;
    owner: boolean;
    visibility: "private" | "unlisted" | "public";
    versions: readonly MapVersionRow[];
    busy?: string | undefined;
    problem?: MsgRef | undefined;
    /** Deleting or archiving is on its way. */
    removing?: boolean;
    onEdit: () => void;
    onCreateRoom: () => void;
    onRules: (number: number) => void;
    onDeprecate: (id: string) => void;
    onVisibility: (visibility: "private" | "unlisted" | "public") => void;
    onRemove: () => void;
  }

  const {
    title,
    description,
    owner,
    visibility,
    versions,
    busy,
    problem,
    removing = false,
    onEdit,
    onCreateRoom,
    onRules,
    onDeprecate,
    onVisibility,
    onRemove,
  }: Props = $props();

  // A map with a published version is archived, not deleted (02 §1.12).
  const ask = $derived(removeText(versions.length > 0));
  let confirming = $state(false);

  const latest = $derived(versions.find((v) => v.lifecycle === "current") ?? versions[0]);
  const VISIBILITIES = ["private", "unlisted", "public"] as const;
  const messages = getMessagesContext();
</script>

{#snippet main(where: string)}
  <span class="actions" data-testid={`map-actions-${where}`}>
    {#if latest !== undefined}
      <Button
        label={{ key: "maps.detail.createRoom" }}
        variant={owner ? "secondary" : "primary"}
        onPress={onCreateRoom}
      />
    {/if}
    {#if owner}
      <Button label={{ key: "maps.detail.edit" }} icon="ui.edit" variant="primary" onPress={onEdit} />
    {/if}
  </span>
{/snippet}

<div class="detail" data-testid="map-detail">
  <div class="page">
    <div class="head">
      <div class="title">
        <Heading msg={userText(title)} level={2} />
        {#if description !== ""}
          <Text msg={userText(description)} role="body" tone="secondary" />
        {/if}
      </div>
      <span class="head-actions">{@render main("head")}</span>
    </div>

    {#if problem !== undefined}
      <Banner tone="danger" title={problem} />
    {/if}

    <div class="columns">
      <section class="column" aria-labelledby="map-facts">
        <Heading msg={{ key: "maps.detail.facts" }} level={3} id="map-facts" />
        {#if latest === undefined}
          <Text msg={{ key: "maps.detail.unpublished" }} role="body" tone="secondary" />
        {:else}
          <KeyValue
            items={[
              { key: { key: "maps.detail.stations" }, value: { key: "maps.detail.stationCount", params: { count: latest.stationCount } }, numeric: true },
              { key: { key: "maps.editor.area.title" }, value: areaMessage(latest.areaM2, unitsOf(messages.formatContext)), numeric: true },
            ]}
          />
          <Button
            variant="tertiary"
            label={{ key: "maps.detail.rules" }}
            onPress={() => onRules(latest.number)}
          />
        {/if}
        {#if owner}
          <Select
            label={{ key: "maps.detail.visibilityLabel" }}
            options={VISIBILITIES.map((v) => ({
              value: v,
              label: { key: `maps.detail.visibility.${v}` },
              description: { key: `maps.detail.visibility.${v}Help` },
            }))}
            value={visibility}
            onChange={(v) => onVisibility(v as (typeof VISIBILITIES)[number])}
          />
        {/if}
      </section>

      <section class="column" aria-labelledby="map-versions" data-testid="map-versions">
        <Heading msg={{ key: "maps.versions.title" }} level={3} id="map-versions" />
        <MapVersionList {versions} {owner} {busy} {onRules} {onDeprecate} />
      </section>
    </div>

    {#if owner}
      <div class="danger" data-testid="map-danger">
        <Divider />
        <DangerRow
          label={ask.label}
          name="remove-map"
          onPress={() => (confirming = true)}
        />
      </div>
    {/if}
  </div>
  <div class="bar">{@render main("bar")}</div>
</div>

<ConfirmSheet
  bind:open={confirming}
  title={ask.title}
  label={ask.label}
  consequence={ask.consequence}
  disabled={removing}
  onConfirm={onRemove}
/>

<style>
  .detail {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-block-size: 100%;
  }

  .page {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 64rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }

  .title {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .head-actions {
    display: none;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .columns {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
  }

  .column {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--wp-space-300);
    min-inline-size: 0;
  }

  .column > :global(.button) {
    align-self: flex-start;
  }

  .danger {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin-block-start: var(--wp-space-400);
  }

  .bar {
    position: sticky;
    inset-block-end: 0;
    z-index: 1;
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-400);
    padding-block-end: calc(var(--wp-space-200) + env(safe-area-inset-bottom));
    background: var(--wp-sys-surface-raised);
  }

  .bar .actions {
    flex-wrap: nowrap;
  }

  .bar .actions > :global(*) {
    flex: 1 1 0;
  }

  @container (min-width: 56rem) {
    .head-actions {
      display: block;
    }

    .bar {
      display: none;
    }

    .page {
      gap: var(--wp-space-500);
      padding: var(--wp-space-600);
    }

    .columns {
      display: grid;
      grid-template-columns: minmax(16rem, 1fr) minmax(0, 2fr);
      align-items: start;
    }
  }
</style>
