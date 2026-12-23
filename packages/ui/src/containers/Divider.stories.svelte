<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Divider from "./Divider.svelte";

  const { Story } = defineMeta({
    title: "Containers/Divider",
    component: Divider,
    parameters: { status: "beta" },
  });
</script>

<Story name="Default">
  {#snippet template()}
    <Stack gap="200">
      <Text msg={displayMessages.card.title} />
      <Divider />
      <Text msg={displayMessages.card.title} />
      <Divider inset />
      <Inline gap="200">
        <Text msg={displayMessages.card.title} />
        <Divider vertical />
        <Text msg={displayMessages.card.title} />
      </Inline>
    </Stack>
  {/snippet}
</Story>
