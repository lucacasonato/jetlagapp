<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import KeyValue from "./KeyValue.svelte";

  const items = [
    { key: displayMessages.key.map, value: displayMessages.value.map },
    { key: displayMessages.key.size, value: displayMessages.value.size },
    { key: displayMessages.key.rotations, value: displayMessages.value.rotations, numeric: true },
    { key: displayMessages.key.units, value: displayMessages.value.units },
  ];

  const { Story } = defineMeta({
    title: "Display/KeyValue",
    component: KeyValue,
    parameters: { status: "beta" },
    args: { items, layout: "inline" },
    argTypes: { layout: { control: "radio", options: ["inline", "stacked"] } },
  });
</script>

<Story name="Default" />

<Story name="Layouts">
  {#snippet template()}
    <Stack gap="600">
      <KeyValue {items} />
      <KeyValue {items} layout="stacked" />
    </Stack>
  {/snippet}
</Story>
