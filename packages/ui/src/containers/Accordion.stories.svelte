<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages, fixtureMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Accordion from "./Accordion.svelte";
  import Disclosure from "./Disclosure.svelte";

  const items = [
    { id: "a", title: displayMessages.disclosure.title },
    { id: "b", title: fixtureMessages.text.short },
    { id: "c", title: fixtureMessages.text.long },
  ];

  const { Story } = defineMeta({
    title: "Containers/Accordion",
    component: Accordion,
    parameters: { status: "beta" },
  });
</script>

<!-- One open at a time. -->
<Story name="Default">
  {#snippet template()}
    <Accordion {items} expanded={["a"]}>
      {#snippet panel()}
        <Text msg={displayMessages.disclosure.body} as="p" />
      {/snippet}
    </Accordion>
  {/snippet}
</Story>

<Story name="Multiple">
  {#snippet template()}
    <Accordion {items} multiple expanded={["a", "b"]}>
      {#snippet panel()}
        <Text msg={displayMessages.disclosure.body} as="p" />
      {/snippet}
    </Accordion>
  {/snippet}
</Story>

<!-- A single disclosure, closed and open. -->
<Story name="Disclosure">
  {#snippet template()}
    <Stack gap="200">
      <Disclosure title={displayMessages.disclosure.title}>
        <Text msg={displayMessages.disclosure.body} as="p" />
      </Disclosure>
      <Disclosure title={displayMessages.disclosure.title} expanded>
        <Text msg={displayMessages.disclosure.body} as="p" />
      </Disclosure>
    </Stack>
  {/snippet}
</Story>
