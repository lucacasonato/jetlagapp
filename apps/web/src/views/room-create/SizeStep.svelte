<!--
  Step 2: game size and units (03 §4.2). Units are a room setting only (V2-2),
  and the text under the control says so. "What changes with size?" is a
  disclosure with the numbers of each size, in the chosen units.
-->
<script lang="ts">
  import {
    Banner,
    Disclosure,
    KeyValue,
    RadioGroup,
    SegmentedControl,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type {
    RoomCreateActions,
    SizeCode,
    SizeStepModel,
    UnitsCode,
  } from "./types.ts";

  interface Props {
    model: SizeStepModel;
    actions: Pick<RoomCreateActions, "onSize" | "onUnits">;
  }

  const { model, actions }: Props = $props();
</script>

<Stack gap="400">
  <RadioGroup
    label={ref("rooms.create.size.label")}
    options={model.sizes}
    value={model.size}
    onChange={(value) => actions.onSize(value as SizeCode)}
  />

  {#if model.suggestion !== undefined}
    <Text msg={model.suggestion} role="callout" tone="secondary" />
  {/if}
  {#if model.mismatch !== undefined}
    <Banner tone="warning" title={model.mismatch} />
  {/if}

  <Disclosure title={ref("rooms.create.size.compareTitle")} level={3}>
    <Stack gap="400">
      {#each model.compare as row (row.size)}
        <Stack gap="100">
          <Text msg={row.label} role="bodyStrong" />
          <KeyValue
            layout="inline"
            items={[
              { key: ref("rooms.create.compare.hidingLabel"), value: row.hiding, numeric: true },
              { key: ref("rooms.create.compare.radiusLabel"), value: row.radius, numeric: true },
              { key: ref("rooms.create.compare.photoLabel"), value: row.photo, numeric: true },
              { key: ref("rooms.create.compare.moveLabel"), value: row.move, numeric: true },
            ]}
          />
        </Stack>
      {/each}
    </Stack>
  </Disclosure>

  <Stack gap="200">
    <SegmentedControl
      label={ref("lobby.room.units")}
      options={model.unitOptions}
      value={model.units}
      onChange={(value) => actions.onUnits(value as UnitsCode)}
    />
    <Text msg={ref("rooms.create.units.help")} role="footnote" tone="secondary" />
  </Stack>
</Stack>
