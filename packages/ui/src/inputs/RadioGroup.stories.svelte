<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import RadioGroup from "./RadioGroup.svelte";
  import type { ChoiceOption } from "./types.ts";

  const OPTIONS: readonly ChoiceOption[] = [
    { value: "hiders", label: controlMessages.option.hiders, description: controlMessages.option.hidersNote },
    { value: "seekers", label: controlMessages.option.seekers, description: controlMessages.option.seekersNote },
    { value: "none", label: controlMessages.option.long, disabled: true },
  ];

  const { Story } = defineMeta({
    title: "Primitives/RadioGroup",
    component: RadioGroup,
    parameters: { status: "beta" },
  });
</script>

<!-- Arrow keys move through the options. -->
<Story name="Default">
  {#snippet template()}
    <Stateful initial="hiders">
      {#snippet children(box)}
        <RadioGroup label={controlMessages.label.team} options={OPTIONS} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Grid columns={2} minColumn="card" gap="500">
      <RadioGroup label={controlMessages.label.team} options={OPTIONS} value="seekers" />
      <RadioGroup label={controlMessages.label.team} options={OPTIONS} />
      <RadioGroup label={controlMessages.label.team} options={OPTIONS} value="hiders" disabled />
    </Grid>
  {/snippet}
</Story>
