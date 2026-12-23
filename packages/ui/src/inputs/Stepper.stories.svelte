<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages, rotations } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Stepper from "./Stepper.svelte";

  const { Story } = defineMeta({
    title: "Primitives/Stepper",
    component: Stepper,
    parameters: { status: "beta" },
    args: { min: 0, max: 10, step: 1, disabled: false },
    argTypes: {
      min: { control: "number" },
      max: { control: "number" },
      step: { control: { type: "number", min: 1 } },
      disabled: { control: "boolean" },
    },
  });
</script>

<!-- Buttons and arrow keys. Page up and down step by ten. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, format: _format, ...props } = args}
    <Stateful initial={3}>
      {#snippet children(box)}
        <Stepper {...props} label={controlMessages.label.rotations} format={(n) => rotations(n)} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- At the minimum, in the middle, at the maximum, disabled. -->
<Story name="Matrix">
  {#snippet template()}
    <Grid columns={2} gap="500">
      <Stepper label={controlMessages.label.rotations} min={0} max={5} value={0} />
      <Stepper label={controlMessages.label.rotations} min={0} max={5} value={3} format={(n) => rotations(n)} />
      <Stepper label={controlMessages.label.rotations} min={0} max={5} value={5} />
      <Stepper label={controlMessages.label.rotations} value={2} disabled />
    </Grid>
  {/snippet}
</Story>
