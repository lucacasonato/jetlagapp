<!--
  Step 5: the room as it will be created (03 §4.2). The summary is the same
  component the lobby uses. What the host chose elsewhere is listed under it,
  with a way back to each step. Open problems are listed with the step that
  has them.
-->
<script lang="ts">
  import {
    Button,
    Divider,
    Heading,
    Inline,
    KeyValue,
    ListItem,
    RoomSettingsSummary,
    Stack,
    Text,
    userText,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type { ReviewModel, RoomCreateActions, StepId } from "./types.ts";

  interface Props {
    model: ReviewModel;
    stepIds: readonly StepId[];
    actions: Pick<RoomCreateActions, "onGoTo">;
    /** Edit links are for the stepper. A wide page has everything on screen. */
    editable: boolean;
  }

  const { model, stepIds, actions, editable }: Props = $props();

  function edit(step: StepId): void {
    actions.onGoTo(stepIds.indexOf(step));
  }
</script>

<Stack gap="400">
  <Inline justify="between" align="center" wrap={false}>
    <Heading msg={userText(model.name)} level={3} />
    {#if editable}
      <Button
        variant="tertiary"
        label={ref("rooms.create.review.edit")}
        onPress={() => edit("map")}
      />
    {/if}
  </Inline>

  {#if model.room !== undefined}
    <RoomSettingsSummary room={model.room} />
  {/if}

  <Divider />

  <KeyValue
    layout="inline"
    items={[
      { key: ref("rooms.create.deck.label"), value: model.deck },
      { key: ref("rooms.create.retention.label"), value: model.retention },
    ]}
  />
  <Stack gap="100">
    {#each model.flags as flag, index (index)}
      <Text msg={flag} role="callout" tone="secondary" />
    {/each}
  </Stack>

  {#if model.issues.length > 0}
    <Divider />
    <Stack gap="100">
      {#each model.issues as issue, index (index)}
        <ListItem
          title={issue.text}
          onPress={editable ? () => edit(issue.step) : undefined}
        />
      {/each}
    </Stack>
  {/if}
</Stack>
