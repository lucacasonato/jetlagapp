<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages, rocks } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Slider from "./Slider.svelte";

  const { Story } = defineMeta({
    title: "Primitives/Slider",
    component: Slider,
    parameters: { status: "beta" },
    args: { min: 0, max: 100, step: 5, steppers: true, disabled: false },
    argTypes: {
      min: { control: "number" },
      max: { control: "number" },
      step: { control: { type: "number", min: 1 } },
      steppers: { control: "boolean" },
      disabled: { control: "boolean" },
    },
  });
</script>

<!-- Drag, use the arrow keys, or press minus and plus. -->
<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, format: _format, marks: _marks, ...props } = args}
    <Stateful initial={40}>
      {#snippet children(box)}
        <Slider {...props} label={controlMessages.label.radar} marks={[0, 50, 100]} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- The value text comes from a message, so it follows the locale. -->
<Story name="Formatted value">
  {#snippet template()}
    <Stateful initial={3}>
      {#snippet children(box)}
        <Slider
          label={controlMessages.label.radar}
          min={1}
          max={8}
          format={(count) => rocks(count)}
          bind:value={box.value}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      <Slider label={controlMessages.label.radar} value={0} />
      <Slider label={controlMessages.label.radar} value={50} marks={[0, 25, 50, 75, 100]} />
      <Slider label={controlMessages.label.radar} value={100} steppers={false} />
      <Slider label={controlMessages.label.radar} value={30} disabled />
    </Stack>
  {/snippet}
</Story>
