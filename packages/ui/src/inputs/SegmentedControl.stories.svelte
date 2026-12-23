<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import SegmentedControl from "./SegmentedControl.svelte";
  import type { ChoiceOption } from "./types.ts";

  const SIZES: readonly ChoiceOption[] = [
    { value: "S", label: controlMessages.option.small },
    { value: "M", label: controlMessages.option.medium },
    { value: "L", label: controlMessages.option.large },
  ];
  const VIEWS: readonly ChoiceOption[] = [
    { value: "map", label: controlMessages.option.map, icon: "category.radar" },
    { value: "feed", label: controlMessages.option.feed, icon: "card.powerup" },
  ];
  const FIVE: readonly ChoiceOption[] = [
    ...SIZES,
    { value: "XL", label: controlMessages.option.metric },
    { value: "XXL", label: controlMessages.option.long },
  ];

  const { Story } = defineMeta({
    title: "Primitives/SegmentedControl",
    component: SegmentedControl,
    parameters: { status: "beta" },
    args: { size: "md", disabled: false },
    argTypes: {
      size: { control: "radio", options: ["md", "sm"] },
      disabled: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, options: _options, ...props } = args}
    <Stateful initial="M">
      {#snippet children(box)}
        <SegmentedControl {...props} label={controlMessages.label.size} options={SIZES} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      <SegmentedControl label={controlMessages.label.size} options={SIZES} value="M" />
      <SegmentedControl label={controlMessages.label.size} options={SIZES} value="S" size="sm" />
      <SegmentedControl label={controlMessages.label.view} options={VIEWS} value="map" />
      <SegmentedControl label={controlMessages.label.size} options={FIVE} value="XL" />
      <SegmentedControl label={controlMessages.label.size} options={SIZES} />
      <SegmentedControl label={controlMessages.label.size} options={SIZES} value="L" disabled />
    </Stack>
  {/snippet}
</Story>
