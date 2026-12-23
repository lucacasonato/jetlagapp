<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import type { ListboxOption } from "./combobox.ts";
  import SearchField from "./SearchField.svelte";

  const STATIONS: readonly ListboxOption[] = [
    { id: "zurich", label: controlMessages.station.zurich },
    { id: "bern", label: controlMessages.station.bern },
    { id: "basel", label: controlMessages.station.basel },
    { id: "luzern", label: controlMessages.station.luzern },
  ];

  const { Story } = defineMeta({
    title: "Primitives/SearchField",
    component: SearchField,
    parameters: { status: "beta" },
  });
</script>

<!-- Type to open the suggestions. Arrow keys move, Enter picks, Escape closes. -->
<Story name="Default">
  {#snippet template()}
    <Stateful initial="">
      {#snippet children(box)}
        <SearchField
          label={controlMessages.label.search}
          placeholder={controlMessages.placeholder.search}
          suggestions={STATIONS}
          bind:value={box.value}
          onSelect={(id) => (box.value = id)}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Stack gap="500">
      <SearchField label={controlMessages.label.search} placeholder={controlMessages.placeholder.search} value="" />
      <SearchField label={controlMessages.label.search} placeholder={controlMessages.placeholder.search} value="zu" />
      <SearchField label={controlMessages.label.search} placeholder={controlMessages.placeholder.search} value="" disabled />
    </Stack>
  {/snippet}
</Story>
