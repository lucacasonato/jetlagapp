<!--
  Step 1: the map and the name of the room (03 §4.2). The map list is a radio
  group, so it works with the keyboard and a screen reader. The version that
  will be pinned is named under it.
-->
<script lang="ts">
  import {
    Banner,
    Checkbox,
    RadioGroup,
    SegmentedControl,
    Skeleton,
    Stack,
    Text,
    TextField,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type { MapStepModel, MapTab, RoomCreateActions } from "./types.ts";

  interface Props {
    model: MapStepModel;
    actions: Pick<
      RoomCreateActions,
      "onMapTab" | "onSelectMap" | "onName" | "onConfirmDeprecated"
    >;
  }

  const { model, actions }: Props = $props();
</script>

<Stack gap="400">
  <SegmentedControl
    label={ref("rooms.create.map.tabs")}
    value={model.tab}
    options={[
      { value: "mine", label: ref("rooms.create.map.tabMine") },
      { value: "public", label: ref("rooms.create.map.tabPublic") },
    ]}
    onChange={(value) => actions.onMapTab(value as MapTab)}
  />

  {#if model.loading}
    <!-- Rows where the list will be, as the other lists wait. -->
    <div class="loading" data-testid="map-list-loading">
      <Skeleton shape="card" label={ref("common.state.loading")} />
      <Skeleton shape="card" />
      <Skeleton shape="card" />
    </div>
  {:else if model.loadError !== undefined}
    <Banner tone="danger" title={model.loadError} />
  {:else if model.empty !== undefined}
    <Text msg={model.empty} tone="secondary" />
  {:else}
    <RadioGroup
      label={ref("rooms.create.map.label")}
      options={model.options}
      value={model.selected}
      onChange={actions.onSelectMap}
    />
  {/if}

  {#if model.mapError !== undefined}
    <Text msg={model.mapError} role="callout" tone="danger" />
  {/if}

  {#if model.pinned !== undefined}
    <Text msg={model.pinned} role="callout" tone="secondary" />
  {/if}

  {#if model.deprecated}
    <Banner
      tone="warning"
      title={ref("rooms.create.map.deprecatedTitle")}
      body={ref("rooms.create.map.deprecatedBody")}
    />
    <Checkbox
      label={ref("rooms.create.map.deprecatedConfirm")}
      checked={model.confirmDeprecated}
      onChange={actions.onConfirmDeprecated}
    />
  {/if}

  <TextField
    label={ref("rooms.create.name.label")}
    value={model.name}
    error={model.nameError}
    maxlength={60}
    autocomplete="off"
    required
    onInput={actions.onName}
  />
</Stack>

<style>
  .loading {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
