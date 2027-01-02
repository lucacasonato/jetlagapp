<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Grid from "../foundations/Grid.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Select from "./Select.svelte";
  import type { ChoiceOption } from "./types.ts";

  const STATIONS: readonly ChoiceOption[] = [
    { value: "zurich", label: controlMessages.station.zurich },
    { value: "bern", label: controlMessages.station.bern },
    { value: "basel", label: controlMessages.station.basel },
    { value: "luzern", label: controlMessages.station.luzern },
    { value: "stGallen", label: controlMessages.station.stGallen, disabled: true },
  ];

  const { Story } = defineMeta({
    title: "Primitives/Select",
    component: Select,
    parameters: { status: "beta" },
    args: { searchable: false, disabled: false, required: false },
    argTypes: {
      searchable: { control: "boolean" },
      disabled: { control: "boolean" },
      required: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { value: _value, label: _label, options: _options, ...props } = args}
    <Stateful initial={undefined as string | undefined} show={(v) => v ?? ""}>
      {#snippet children(box)}
        <Select {...props} label={controlMessages.label.station} options={STATIONS} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- The field opens a search overlay: type to filter, arrow keys move, Enter picks, Escape closes. -->
<Story name="Searchable">
  {#snippet template()}
    <Stateful initial={undefined as string | undefined} show={(v) => v ?? ""}>
      {#snippet children(box)}
        <Select searchable label={controlMessages.label.station} options={STATIONS} bind:value={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<Story name="Matrix">
  {#snippet template()}
    <Grid columns={2} gap="400">
      <Select label={controlMessages.label.station} options={STATIONS} />
      <Select label={controlMessages.label.station} options={STATIONS} value="bern" />
      <Select
        label={controlMessages.label.station}
        options={STATIONS}
        supportingText={controlMessages.hint.name}
        placeholder={controlMessages.placeholder.station}
      />
      <Select label={controlMessages.label.station} options={STATIONS} error={controlMessages.error.station} />
      <Select label={controlMessages.label.station} options={STATIONS} value="bern" disabled />
      <Select searchable label={controlMessages.label.station} options={STATIONS} value="basel" />
    </Grid>
  {/snippet}
</Story>
