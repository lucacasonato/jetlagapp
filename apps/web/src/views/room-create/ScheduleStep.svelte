<!--
  Step 4: the schedule (03 §4.2, §8.6). Every game day is a date and two wall
  times in the room's zone. Rest periods are derived: the exact time between
  one day's end and the next day's start, with a note when the clocks change
  in between. A time the clocks skip is an error, and one they repeat asks
  which one is meant.
-->
<script lang="ts">
  import {
    Button,
    Card,
    DateTimePicker,
    Divider,
    Heading,
    Icon,
    IconButton,
    Inline,
    SegmentedControl,
    Select,
    Stack,
    Switch,
    Text,
    ZonedTime,
  } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import type { RoomCreateActions, ScheduleStepModel } from "./types.ts";
  import ZonePicker from "./ZonePicker.svelte";

  interface Props {
    model: ScheduleStepModel;
    actions: Pick<
      RoomCreateActions,
      | "onZone"
      | "onPlayNow"
      | "onAddDay"
      | "onRemoveDay"
      | "onDayDate"
      | "onDayTime"
      | "onDayChoice"
      | "onHardOut"
      | "onHardOutDate"
      | "onHardOutTime"
      | "onHardOutChoice"
    >;
  }

  const { model, actions }: Props = $props();
</script>

<Stack gap="400">
  <Select
    label={ref("rooms.create.zone.label")}
    supportingText={ref("rooms.create.zone.help")}
    options={model.zones}
    value={model.zone}
    searchable
    onChange={actions.onZone}
  />

  <SegmentedControl
    label={ref("rooms.create.schedule.mode")}
    value={model.playNow ? "now" : "days"}
    options={[
      { value: "days", label: ref("rooms.create.schedule.modeDays") },
      { value: "now", label: ref("rooms.create.schedule.modeNow") },
    ]}
    onChange={(value) => actions.onPlayNow(value === "now")}
  />

  {#if model.playNow}
    <Text msg={ref("rooms.create.schedule.nowHelp")} role="callout" tone="secondary" />
  {:else}
    <Stack gap="300">
      {#each model.days as day (day.id)}
        <div data-testid={`day-${day.number}`}>
          <Card variant="outlined">
            <Stack gap="300">
              <Inline justify="between" align="center" wrap={false}>
                <Heading msg={ref("rooms.create.day.title", { number: day.number })} level={3} />
                <IconButton
                  icon="ui.close"
                  label={ref("rooms.create.day.remove", { number: day.number })}
                  variant="standard"
                  onPress={() => actions.onRemoveDay(day.id)}
                />
              </Inline>
              <DateTimePicker
                mode="date"
                label={ref("rooms.create.day.date")}
                value={day.date}
                error={day.errors.date}
                onChange={(value) => actions.onDayDate(day.id, value)}
              />
              <Inline gap="300" wrap={false} align="start">
                <div class="half">
                  <DateTimePicker
                    mode="time"
                    label={ref("rooms.create.day.start")}
                    value={day.start}
                    error={day.errors.start}
                    onChange={(value) => actions.onDayTime(day.id, "start", value)}
                  />
                </div>
                <div class="half">
                  <DateTimePicker
                    mode="time"
                    label={ref("rooms.create.day.end")}
                    value={day.end}
                    error={day.errors.end}
                    onChange={(value) => actions.onDayTime(day.id, "end", value)}
                  />
                </div>
              </Inline>
              {#if day.startChoice !== undefined}
                <ZonePicker
                  label={ref("rooms.create.day.startTwice")}
                  choice={day.startChoice}
                  onChange={(which) => actions.onDayChoice(day.id, "start", which)}
                />
              {/if}
              {#if day.endChoice !== undefined}
                <ZonePicker
                  label={ref("rooms.create.day.endTwice")}
                  choice={day.endChoice}
                  onChange={(which) => actions.onDayChoice(day.id, "end", which)}
                />
              {/if}
              {#if model.viewerZone !== undefined && day.startsAt !== undefined && day.endsAt !== undefined}
                <div class="when">
                  <Text msg={ref("rooms.create.day.starts")} role="caption" tone="secondary" />
                  <ZonedTime value={day.startsAt} viewerTimeZone={model.viewerZone} />
                  <Text msg={ref("rooms.create.day.ends")} role="caption" tone="secondary" />
                  <ZonedTime value={day.endsAt} viewerTimeZone={model.viewerZone} />
                </div>
              {/if}
            </Stack>
          </Card>
        </div>
        {#if day.rest !== undefined}
          <div class="rest" data-testid={`rest-${day.number}`} data-short={day.rest.short || undefined}>
            <Stack gap="100">
              <Inline gap="200" align="center">
                <Icon name={day.rest.short ? "ui.warning" : "ui.check"} size="sm" />
                <Text msg={day.rest.duration} role="bodyStrong" numeric />
              </Inline>
              {#if day.rest.note !== undefined}
                <Text msg={day.rest.note} role="footnote" tone="secondary" />
              {/if}
            </Stack>
          </div>
        {/if}
      {/each}
      {#if model.problem !== undefined}
        <Text msg={model.problem} role="callout" tone="danger" />
      {/if}
      {#if model.canAdd}
        <Button
          variant="secondary"
          label={ref("rooms.create.day.add")}
          onPress={actions.onAddDay}
        />
      {/if}
      <Text msg={ref("rooms.create.rest.help")} role="footnote" tone="secondary" />
    </Stack>
  {/if}

  <Divider />

  <Stack gap="300">
    <Switch
      label={ref("rooms.create.hardOut.label")}
      description={ref("rooms.create.hardOut.help")}
      checked={model.hardOut.enabled}
      onChange={actions.onHardOut}
    />
    {#if model.hardOut.enabled}
      <Inline gap="300" wrap={false} align="start">
        <div class="half">
          <DateTimePicker
            mode="date"
            label={ref("rooms.create.hardOut.date")}
            value={model.hardOut.date}
            error={model.hardOut.dateError}
            onChange={actions.onHardOutDate}
          />
        </div>
        <div class="half">
          <DateTimePicker
            mode="time"
            label={ref("rooms.create.hardOut.time")}
            value={model.hardOut.time}
            error={model.hardOut.timeError}
            onChange={actions.onHardOutTime}
          />
        </div>
      </Inline>
      {#if model.hardOut.choice !== undefined}
        <ZonePicker
          label={ref("rooms.create.hardOut.twice")}
          choice={model.hardOut.choice}
          onChange={actions.onHardOutChoice}
        />
      {/if}
      {#if model.viewerZone !== undefined && model.hardOut.at !== undefined}
        <ZonedTime value={model.hardOut.at} viewerTimeZone={model.viewerZone} />
      {/if}
    {/if}
  </Stack>
</Stack>

<style>
  .half {
    flex: 1;
    min-inline-size: 0;
  }

  .when {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--wp-space-100) var(--wp-space-300);
    align-items: baseline;
  }

  .rest {
    padding-inline: var(--wp-space-300);
    color: var(--wp-sys-text-secondary);
  }

  .rest[data-short] {
    color: var(--wp-sys-text-primary);
  }
</style>
