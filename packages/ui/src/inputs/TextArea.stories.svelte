<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import TextArea from "./TextArea.svelte";

  const { Story } = defineMeta({
    title: "Primitives/TextArea",
    component: TextArea,
    parameters: { status: "beta" },
    args: { minRows: 3, maxRows: 8, maxlength: 80 },
    argTypes: {
      minRows: { control: { type: "number", min: 1, max: 6 } },
      maxRows: { control: { type: "number", min: 3, max: 12 } },
      maxlength: { control: { type: "number", min: 10, max: 500 } },
    },
  });
</script>

<!-- Grows with the text, then scrolls. The counter shows the limit. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, ...props } = args}
    <Stateful initial="">
      {#snippet children(box)}
        <TextArea
          {...props}
          label={controlMessages.label.notes}
          supportingText={controlMessages.hint.notes}
          bind:value={box.value}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- Fills the counter to its limit. -->
<Story name="At the limit">
  {#snippet template()}
    <TextArea label={controlMessages.label.notes} maxlength={12} value="Twelve chars" />
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Grid columns={2} gap="400">
      <TextArea label={controlMessages.label.notes} value="" />
      <TextArea label={controlMessages.label.notes} value="Meet at the lake." supportingText={controlMessages.hint.notes} maxlength={80} />
      <TextArea label={controlMessages.label.notes} value="Meet at the lake." error={controlMessages.error.name} />
      <TextArea label={controlMessages.label.notes} value="Meet at the lake." disabled />
      <TextArea label={controlMessages.label.notes} value="Meet at the lake." readonly />
      <TextArea label={controlMessages.label.notes} value="One&#10;two&#10;three&#10;four&#10;five&#10;six" minRows={2} maxRows={4} />
    </Grid>
  {/snippet}
</Story>
