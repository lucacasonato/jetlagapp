<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import DateTimePicker from "./DateTimePicker.svelte";

  const DAY = Temporal.PlainDate.from("2026-06-13");
  const TIME = Temporal.PlainTime.from("09:00");
  // 09:00 on the game day in Zurich.
  const START = Temporal.ZonedDateTime.from("2026-06-13T09:00:00+02:00[Europe/Zurich]");

  const { Story } = defineMeta({
    title: "Primitives/DateTimePicker",
    component: DateTimePicker,
    parameters: { status: "beta" },
  });
</script>

<!-- Date and time in the game's time zone, shown next to the field. -->
<Story name="Default">
  {#snippet template()}
    <Stateful initial={START} show={(v) => v.toString()}>
      {#snippet children(box)}
        <DateTimePicker
          mode="datetime"
          label={controlMessages.label.dayStart}
          value={box.value}
          onChange={(next) => (box.value = next)}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      <!-- A date with a time needs more than half of a phone, so it has a row of its own. -->
      <DateTimePicker mode="datetime" label={controlMessages.label.dayStart} value={START} />
      <DateTimePicker mode="datetime" label={controlMessages.label.dayEnd} timeZone="Asia/Tokyo" value={START} />
      <Grid columns={2} gap="400">
      <DateTimePicker mode="date" label={controlMessages.label.dayStart} value={DAY} />
      <DateTimePicker mode="time" label={controlMessages.label.dayStart} value={TIME} />
      <DateTimePicker mode="date" label={controlMessages.label.dayStart} />
      <DateTimePicker
        mode="date"
        label={controlMessages.label.dayStart}
        value={DAY}
        error={controlMessages.error.date}
        min={Temporal.PlainDate.from("2026-06-01")}
      />
      <DateTimePicker mode="date" label={controlMessages.label.dayStart} value={DAY} disabled />
      <DateTimePicker mode="time" label={controlMessages.label.dayEnd} supportingText={controlMessages.hint.rest} />
      </Grid>
    </Stack>
  {/snippet}
</Story>
