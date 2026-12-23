<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { controlMessages } from "@jetlag/fixtures/controls-messages";
  import Stack from "../foundations/Stack.svelte";
  import Stateful from "../harness/Stateful.svelte";
  import Switch from "./Switch.svelte";

  const { Story } = defineMeta({
    title: "Primitives/Switch",
    component: Switch,
    parameters: { status: "beta" },
  });
</script>

<Story name="Default">
  {#snippet template()}
    <Stateful initial={false} show={(on) => (on ? "on" : "off")}>
      {#snippet children(box)}
        <Switch
          label={controlMessages.label.sound}
          description={controlMessages.hint.sound}
          bind:checked={box.value}
        />
      {/snippet}
    </Stateful>
  {/snippet}
</Story>

<!-- On, off, disabled, with and without a description. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="200">
      <Switch label={controlMessages.label.sound} checked={false} />
      <Switch label={controlMessages.label.sound} checked={true} />
      <Switch label={controlMessages.label.sound} description={controlMessages.hint.sound} checked={true} />
      <Switch label={controlMessages.label.sound} disabled checked={false} />
      <Switch label={controlMessages.label.sound} disabled checked={true} />
      <Switch label={controlMessages.label.sound} description={controlMessages.hint.sound} checked={false} disabled />
    </Stack>
  {/snippet}
</Story>
