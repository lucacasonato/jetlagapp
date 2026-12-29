<!--
  A map's published versions, newest first (02 §1.12): the number, whether it
  is the current one, superseded or marked wrong, when it was published, the
  author's note and its size. Each opens its Map rules page. The owner can
  mark a version as wrong ("Deprecated"): rooms in the lobby are told to move
  on, running games keep it. A dialog asks first.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Tag from "../display/Tag.svelte";
  import Text from "../foundations/Text.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import Dialog from "../overlays/Dialog.svelte";
  import Menu from "../overlays/Menu.svelte";
  import { userText } from "../msg.ts";
  import type { MapVersionRow } from "./map-editor.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { areaMessage, unitsOf } from "./area.ts";

  interface Props {
    versions: readonly MapVersionRow[];
    /** The viewer owns the map. */
    owner?: boolean;
    /** The version being marked. */
    busy?: string | undefined;
    onRules?: ((number: number) => void) | undefined;
    onDeprecate?: ((id: string) => void) | undefined;
  }

  const { versions, owner = false, busy, onRules, onDeprecate }: Props = $props();

  const TONES = { current: "success", superseded: "neutral", deprecated: "danger" } as const;
  let asking = $state<MapVersionRow>();
  // The "More" menu of a version: mark it as wrong.
  let menuFor = $state<string>();
  const anchors = $state<Record<string, HTMLButtonElement | undefined>>({});
  const menuVersion = $derived(versions.find((v) => v.id === menuFor));

  // Areas in the viewer's units ("129 km²", "49.8 sq mi").
  const messages = getMessagesContext();
  const areaText = (m2: number): string =>
    messages.resolve(areaMessage(m2, unitsOf(messages.formatContext)));
</script>

<div class="versions" data-version-list>
  {#if versions.length === 0}
    <Text msg={{ key: "maps.versions.none" }} role="body" tone="secondary" />
  {:else}
    <ol class="list">
      {#each versions as v (v.id)}
        <li class="version" data-version={v.number} data-lifecycle={v.lifecycle}>
          <div class="head">
            <Text msg={{ key: "maps.versions.number", params: { number: v.number } }} role="headline" as="h3" />
            <Tag label={{ key: `maps.versions.lifecycle.${v.lifecycle}` }} tone={TONES[v.lifecycle]} />
            {#if owner && v.lifecycle !== "deprecated"}
              <span class="more">
                <IconButton
                  icon="ui.more"
                  label={{ key: "maps.versions.more", params: { number: v.number } }}
                  disabled={busy === v.id}
                  onPress={(): void => {
                    menuFor = v.id;
                  }}
                  bind:element={anchors[v.id]}
                />
              </span>
            {/if}
          </div>
          <Text
            msg={v.publishedAt === undefined
              ? { key: "maps.versions.meta", params: { stations: v.stationCount, area: areaText(v.areaM2) } }
              : {
                key: "maps.versions.metaAt",
                params: { at: v.publishedAt, stations: v.stationCount, area: areaText(v.areaM2) },
              }}
            role="footnote"
            tone="secondary"
          />
          {#if v.changelog !== ""}
            <p class="note"><Text msg={userText(v.changelog)} role="body" /></p>
          {/if}
          <div class="actions">
            <Button
              variant="tertiary"
              size="md"
              label={{ key: "maps.versions.rules" }}
              onPress={() => onRules?.(v.number)}
            />
          </div>
        </li>
      {/each}
    </ol>
  {/if}
</div>

{#if menuVersion !== undefined}
  <Menu
    open
    anchor={anchors[menuVersion.id]}
    label={{ key: "maps.versions.more", params: { number: menuVersion.number } }}
    items={[{ id: "deprecate", label: { key: "maps.versions.deprecate" }, icon: "ui.warning", destructive: true }]}
    onSelect={() => {
      asking = menuVersion;
      menuFor = undefined;
    }}
    onDismiss={() => (menuFor = undefined)}
  />
{/if}

{#if asking !== undefined}
  <Dialog
    open
    destructive
    title={{ key: "maps.versions.deprecateTitle", params: { number: asking.number } }}
    body={{ key: "maps.versions.deprecateBody" }}
    actions={[
      { label: { key: "maps.editor.cancel" }, cancel: true, onPress: () => (asking = undefined) },
      {
        label: { key: "maps.versions.deprecateConfirm" },
        variant: "destructive",
        onPress: () => {
          const id = asking?.id;
          asking = undefined;
          if (id !== undefined) onDeprecate?.(id);
        },
      },
    ]}
    onDismiss={() => (asking = undefined)}
  />
{/if}

<style>
  .versions {
    display: flex;
    flex-direction: column;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .version {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 1px var(--wp-sys-border-subtle);
  }

  .version[data-lifecycle="deprecated"] {
    box-shadow: inset 3px 0 0 var(--wp-sys-status-danger-fg), inset 0 0 0 1px var(--wp-sys-border-subtle);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .more {
    margin-inline-start: auto;
    margin-inline-end: calc(var(--wp-space-200) * -1);
  }

  .note {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    margin-inline-start: calc(var(--wp-space-300) * -1);
  }
</style>
