<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Checkbox from "./Checkbox.svelte";

  const { Story } = defineMeta({
    title: "Primitives/Checkbox",
    component: Checkbox,
    parameters: { status: "beta" },
  });
</script>

<Story name="Default">
  {#snippet template()}
    <Stateful initial={false} show={(on) => (on ? "on" : "off")}>
      {#snippet children(box)}
        <Checkbox label={controlMessages.label.alerts} bind:checked={box.value} />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- Unchecked, checked, mixed, disabled; the iOS look drops the box inside a list. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      <Stack gap="100">
        <Checkbox label={controlMessages.label.alerts} checked={false} />
        <Checkbox label={controlMessages.label.alerts} description={controlMessages.hint.sound} checked={true} />
        <Checkbox label={controlMessages.label.alerts} indeterminate />
        <Checkbox label={controlMessages.label.alerts} disabled />
        <Checkbox label={controlMessages.label.alerts} disabled checked={true} />
      </Stack>
      <Stack gap="100">
        <Checkbox inList label={controlMessages.label.alerts} checked={false} />
        <Checkbox inList label={controlMessages.label.alerts} checked={true} />
        <Checkbox inList label={controlMessages.label.alerts} indeterminate />
        <Checkbox inList label={controlMessages.label.alerts} disabled checked={true} />
      </Stack>
    </Stack>
  {/snippet}
</Story>
