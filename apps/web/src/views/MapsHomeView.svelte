<!--
  The Maps tab (03 §2.3, M1): the author's maps, newest edit first, and New
  map. A view: rows come in as props, presses go out as callbacks.

  On a phone New map stays at the bottom of the screen, in reach of the
  thumb; from a wide window it sits at the head of the page. New map asks for
  a name in a dialog and opens the editor.
-->
<script lang="ts">
  import {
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

  interface Props {
    status: "loading" | "failed" | "ready";
    maps: readonly { readonly id: string; readonly title: UserText; readonly subtitle: MsgRef }[];
    /** Making a map needs the base game. */
    create: "open" | "locked" | "hidden";
    creating?: boolean;
    createFailed?: MsgRef | undefined;
    onOpen: (id: string) => void;
    onCreate: (title: string) => void;
    onUnlock: () => void;
    onRetry: () => void;
  }

  const { status, maps, create, creating = false, createFailed, onOpen, onCreate, onUnlock, onRetry }: Props = $props();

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
            <ListItem title={row.title} subtitle={row.subtitle} chevron onPress={() => onOpen(row.id)} />
          {/each}
        </ListSection>
      </List>
    {/if}
  </div>
  {#if status === "ready" && maps.length > 0}
    <div class="bar">{@render newMap("bar")}</div>
  {/if}
</div>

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
