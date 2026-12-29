<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import ForcedStates from "../harness/ForcedStates.svelte";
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

<!--
  An input chip that can be pressed and removed is one surface, with its hover
  and focus ring to the chip's own corners. Left to right: rest; the chip
  hovered; the pointer on the remove button (the chip stays hovered, the
  button's round highlight is inside it); the chip pressed. Below: keyboard focus.
-->
<Story name="Input states">
  {#snippet template()}
    <Stack gap="400">
      <ForcedStates
        forced={[
          { target: ".chip", state: "hover", index: 1 },
          { target: ".chip", state: "hover", index: 2 },
          { target: ".remove .pressable", state: "hover", index: 2 },
          { target: ".chip", state: "press", index: 3 },
        ]}
      >
        <Inline gap="300">
          {#each [0, 1, 2, 3] as n (n)}
            <Chip variant="input" label={displayMessages.chip.matching} onPress={() => {}} onRemove={() => {}} />
          {/each}
        </Inline>
      </ForcedStates>
      <ForcedStates focus=".chip .pressable">
        <Inline gap="300">
          <Chip variant="input" label={displayMessages.chip.matching} onPress={() => {}} onRemove={() => {}} />
        </Inline>
      </ForcedStates>
    </Stack>
  {/snippet}
</Story>
