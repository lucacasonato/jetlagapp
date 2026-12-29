<!--
  Step 3: rules, deck and privacy (03 §4.2). Rotations and how long positions
  are kept are steppers; the rest are switches. The deck is a line with its mix
  and a way into the deck builder.
-->
<script lang="ts">
  import {
    Button,
    DeckRatioBar,
    Divider,
    KeyValue,
    Stack,
    Stepper,
    Switch,
    Text,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type { RoomCreateActions, RulesStepModel } from "./types.ts";

  interface Props {
    model: RulesStepModel;
    actions: Pick<
      RoomCreateActions,
      | "onRotations"
      | "onExpansion"
      | "onAnnounceEndGame"
      | "onInAppDice"
      | "onRequireOfflinePack"
      | "onRetentionDays"
      | "onDeckOpen"
    >;
  }

  const { model, actions }: Props = $props();
</script>

<Stack gap="400">
  <Stack gap="200">
    <Stepper
      label={ref("rooms.create.rotations.label")}
      value={model.rotations}
      min={1}
      max={5}
      onChange={actions.onRotations}
    />
    <Text msg={ref("rooms.create.rotations.help")} role="footnote" tone="secondary" />
  </Stack>

  <Switch
    label={ref("rooms.create.expansion.label")}
    description={ref("rooms.create.expansion.help")}
    checked={model.expansion}
    onChange={actions.onExpansion}
  />
  <Switch
    label={ref("rooms.create.announce.label")}
    description={ref("rooms.create.announce.help")}
    checked={model.announceEndGame}
    onChange={actions.onAnnounceEndGame}
  />
  <Switch
    label={ref("rooms.create.dice.label")}
    description={ref("rooms.create.dice.help")}
    checked={model.inAppDice}
    onChange={actions.onInAppDice}
  />
  <Switch
    label={ref("rooms.create.offline.label")}
    description={ref("rooms.create.offline.help")}
    checked={model.requireOfflinePack}
    onChange={actions.onRequireOfflinePack}
  />

  <Divider />

  <Stack gap="200">
    <Stepper
      label={ref("rooms.create.retention.label")}
      value={model.retentionDays}
      min={0}
      max={7}
      format={(count) => ref("rooms.create.retention.value", { count })}
      onChange={actions.onRetentionDays}
    />
    <Text msg={ref("rooms.create.retention.help")} role="footnote" tone="secondary" />
  </Stack>

  <Divider />

  <Stack gap="300">
    <KeyValue
      layout="inline"
      items={[{ key: ref("rooms.create.deck.label"), value: model.deck.line }]}
    />
    <DeckRatioBar buckets={model.deck.buckets} total={model.deck.total} compact />
    {#if model.deck.problem !== undefined}
      <Text msg={model.deck.problem} role="callout" tone="danger" />
    {/if}
    <div class="deck-action">
      <Button
        variant="secondary"
        label={ref("rooms.deck.customise")}
        onPress={actions.onDeckOpen}
      />
    </div>
  </Stack>
</Stack>

<style>
  .deck-action {
    display: flex;
  }
</style>
