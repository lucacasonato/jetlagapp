<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Chip from "./Chip.svelte";
  import ChipDemo from "./ChipDemo.svelte";

  const { Story } = defineMeta({
    title: "Display/Chip",
    component: Chip,
    parameters: { status: "beta" },
  });
</script>

<!-- A filter chip that toggles, and an input chip that removes itself. -->
<Story name="Interactive">
  {#snippet template()}
    <ChipDemo />
  {/snippet}
</Story>

<!-- Every kind and state. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      <Inline gap="200">
        <Chip label={displayMessages.chip.radar} />
        <Chip label={displayMessages.chip.radar} selected />
        <Chip label={displayMessages.chip.thermometer} icon="category.thermometer" />
        <Chip label={displayMessages.chip.matching} disabled />
      </Inline>
      <Inline gap="200">
        <Chip variant="input" label={displayMessages.chip.radar} onRemove={() => {}} />
        <Chip variant="input" label={displayMessages.chip.matching} onPress={() => {}} onRemove={() => {}} />
      </Inline>
      <Inline gap="200">
        <Chip variant="suggestion" label={displayMessages.chip.thermometer} onPress={() => {}} />
        <Chip variant="suggestion" label={displayMessages.chip.long} onPress={() => {}} />
      </Inline>
    </Stack>
  {/snippet}
</Story>
