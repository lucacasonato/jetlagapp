<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import DurationInput from "./DurationInput.svelte";

  const REST = Temporal.Duration.from("PT1H15M");

  const { Story } = defineMeta({
    title: "Primitives/DurationInput",
    component: DurationInput,
    parameters: { status: "beta" },
  });
</script>

<Story name="Default">
  {#snippet template()}
    <Stateful initial={REST} show={(d) => d.toString()}>
      {#snippet children(box)}
        <DurationInput
          label={controlMessages.label.rest}
          supportingText={controlMessages.hint.rest}
          value={box.value}
          min={Temporal.Duration.from("PT5M")}
          max={Temporal.Duration.from("PT8H")}
          onChange={(next) => (box.value = next)}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      <!-- Three fields need a row of their own on a phone. -->
      <DurationInput label={controlMessages.label.rest} value={REST} fields={["h", "m", "s"]} />
      <Grid columns={2} gap="400">
      <DurationInput label={controlMessages.label.rest} value={REST} />
      <DurationInput label={controlMessages.label.rest} value={REST} fields={["m"]} />
      <DurationInput label={controlMessages.label.rest} value={REST} fields={["m", "s"]} />
      <DurationInput label={controlMessages.label.rest} value={REST} error={controlMessages.error.duration} />
      <DurationInput label={controlMessages.label.rest} value={REST} disabled />
      </Grid>
    </Stack>
  {/snippet}
</Story>
