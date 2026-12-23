<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Stateful from "../harness/Stateful.svelte";
  import Grid from "../foundations/Grid.svelte";
  import TextField from "./TextField.svelte";

  const { Story } = defineMeta({
    title: "Primitives/TextField",
    component: TextField,
    parameters: { status: "beta" },
    args: { type: "text", clearable: true, disabled: false, readonly: false, required: false },
    argTypes: {
      type: { control: "select", options: ["text", "email", "tel", "number", "search"] },
      clearable: { control: "boolean" },
      disabled: { control: "boolean" },
      readonly: { control: "boolean" },
      required: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, ...props } = args}
    <Stateful initial="">
      {#snippet children(box)}
        <TextField
          {...props}
          label={controlMessages.label.name}
          placeholder={controlMessages.placeholder.name}
          supportingText={controlMessages.hint.name}
          bind:value={box.value}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- Empty, filled, error, disabled, read-only, with affixes. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Grid columns={2} gap="400">
      <TextField label={controlMessages.label.name} value="" />
      <TextField label={controlMessages.label.name} placeholder={controlMessages.placeholder.name} value="" />
      <TextField label={controlMessages.label.name} value="Team Orange" />
      <TextField
        label={controlMessages.label.name}
        value="Team Orange"
        supportingText={controlMessages.hint.name}
        clearable
      />
      <TextField
        label={controlMessages.label.name}
        value="X"
        error={controlMessages.error.name}
        supportingText={controlMessages.hint.name}
      />
      <TextField label={controlMessages.label.name} value="Team Orange" disabled />
      <TextField label={controlMessages.label.name} value="Team Orange" readonly />
      <TextField label={controlMessages.label.name} value="" required />
      <TextField label={controlMessages.label.name} value="orange" prefix={controlMessages.affix.at} />
      <TextField label={controlMessages.label.rotations} value="12" suffix={controlMessages.affix.points} type="number" />
      <TextField label={controlMessages.label.email} type="email" value="" />
      <TextField label={fixtureMessages.text.long} value="" supportingText={fixtureMessages.text.long} />
    </Grid>
  {/snippet}
</Story>
