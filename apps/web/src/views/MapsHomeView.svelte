<!--
  The Maps tab (03 §2.3, M1): the author's maps, newest edit first, and New
  map. A view: rows come in as props, presses go out as callbacks.

  Each row has Delete map, or Archive map when the map has a published
  version: a swipe on touch looks, the row's menu everywhere. It asks in a
  small sheet with the hold control before anything goes.

  On a phone New map stays at the bottom of the screen, in reach of the
  thumb; from a wide window it sits at the head of the page. New map asks for
  a name in a dialog and opens the editor.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Dialog,
    EmptyState,
    ErrorState,
    Heading,
    List,
    ListItem,
    ListSection,
    type MsgRef,
    Skeleton,
    TextField,
    type UserText,
  } from "@jetlag/ui";
  import { tick } from "svelte";
  import ConfirmSheet from "./ConfirmSheet.svelte";
  import { removeText } from "./map-remove.ts";

  interface Props {
    status: "loading" | "failed" | "ready";
    maps: readonly {
      readonly id: string;
      readonly title: UserText;
      readonly subtitle: MsgRef;
      /** A published map is archived, not deleted. */
      readonly published: boolean;
    }[];
    /** Making a map needs the base game. */
    create: "open" | "locked" | "hidden";
    creating?: boolean;
    createFailed?: MsgRef | undefined;
    /** A note from the last delete, and why one failed. */
    notice?: MsgRef | undefined;
    removeFailed?: MsgRef | undefined;
    /** A map is being removed. */
    removing?: boolean;
    onOpen: (id: string) => void;
    onCreate: (title: string) => void;
    onRemove: (id: string) => void;
    onDismiss: () => void;
    onUnlock: () => void;
    onRetry: () => void;
  }

  const {
    status,
    maps,
    create,
    creating = false,
    createFailed,
    notice,
    removeFailed,
    removing = false,
    onOpen,
    onCreate,
    onRemove,
    onDismiss,
    onUnlock,
    onRetry,
  }: Props = $props();

  // The map the sheet asks about.
  let confirming = $state(false);
  let target = $state<{ id: string; published: boolean }>();
  const ask = $derived(removeText(target?.published === true));

  let asking = $state(false);
  let name = $state("");
  const start = () => (create === "open" ? (asking = true) : onUnlock());
</script>

{#snippet newMap(where: string)}
  {#if create !== "hidden"}
    <span data-testid={`new-map-${where}`}>
      <Button
        label={{ key: "maps.home.new" }}
        icon={create === "locked" ? "ui.lock" : "ui.add"}
        variant={create === "locked" ? "secondary" : "primary"}
        fullWidth={where === "bar"}
        onPress={start}
      />
    </span>
  {/if}
{/snippet}

<div class="home" data-testid="maps-home" data-state={status}>
  <div class="page">
    <div class="head">
      <Heading msg={{ key: "maps.home.title" }} level={2} />
      <span class="head-action">{@render newMap("head")}</span>
    </div>
    {#if removeFailed !== undefined}
      <div data-testid="maps-problem"><Banner tone="danger" title={removeFailed} dismissible onDismiss={onDismiss} /></div>
    {:else if notice !== undefined}
      <div data-testid="maps-notice"><Banner tone="info" title={notice} dismissible onDismiss={onDismiss} /></div>
    {/if}
    {#if status === "loading"}
      <Skeleton shape="card" />
    {:else if status === "failed"}
      <ErrorState title={{ key: "maps.home.failed.title" }} body={{ key: "maps.home.failed.body" }} {onRetry} />
    {:else if maps.length === 0}
      <div class="empty" data-testid="maps-empty">
        <EmptyState
          title={{ key: "maps.home.empty.title" }}
          body={{ key: create === "locked" ? "maps.home.empty.locked" : "maps.home.empty.body" }}
          action={create === "hidden" ? undefined : { label: { key: "maps.home.new" }, onPress: start, variant: "primary" }}
        />
      </div>
    {:else}
      <List label={{ key: "maps.home.title" }}>
        <ListSection>
          {#each maps as row (row.id)}
            <ListItem
              title={row.title}
              subtitle={row.subtitle}
              chevron
              onPress={() => onOpen(row.id)}
              actions={[
                {
                  label: removeText(row.published).label,
                  variant: "destructive",
                  disabled: removing,
                  // The menu gives focus back to its button as it closes: the
                  // sheet opens after that, so it keeps the focus.
                  onPress: () => {
                    target = { id: row.id, published: row.published };
                    void tick().then(() => (confirming = true));
                  },
                },
              ]}
            />
          {/each}
        </ListSection>
      </List>
    {/if}
  </div>
  {#if status === "ready" && maps.length > 0}
    <div class="bar">{@render newMap("bar")}</div>
  {/if}
</div>

<ConfirmSheet
  bind:open={confirming}
  title={ask.title}
  label={ask.label}
  consequence={ask.consequence}
  disabled={removing}
  onConfirm={() => {
    if (target !== undefined) onRemove(target.id);
  }}
/>

<Dialog
  bind:open={asking}
  title={{ key: "maps.home.create.title" }}
  body={createFailed ?? { key: "maps.home.create.body" }}
  actions={[
    { label: { key: "maps.editor.cancel" }, cancel: true, onPress: () => (asking = false) },
    {
      label: { key: "maps.home.create.button" },
      variant: "primary",
      keepOpen: true,
      disabled: name.trim() === "" || creating,
      onPress: () => onCreate(name),
    },
  ]}
>
  <TextField
    label={{ key: "maps.home.create.name" }}
    placeholder={{ key: "maps.home.create.placeholder" }}
    bind:value={name}
    maxlength={120}
    onSubmit={(v) => {
      if (v.trim() !== "") onCreate(v);
    }}
  />
</Dialog>

<style>
  .home {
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
    max-inline-size: 45rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
  }

  .head {
    display: none;
  }

  .empty {
    padding-block-start: var(--wp-space-600);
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

  @container (min-width: 56rem) {
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--wp-space-300);
    }

    .bar {
      display: none;
    }

    .page {
      gap: var(--wp-space-500);
      padding: var(--wp-space-600);
    }
  }
</style>
