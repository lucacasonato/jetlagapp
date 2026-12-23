<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Box from "./Box.svelte";
  import { SPACES } from "./space.ts";
  import Stack from "./Stack.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Box",
    component: Box,
    parameters: { status: "beta" },
    args: { padding: "400" },
    argTypes: {
      padding: { control: "select", options: SPACES },
      paddingInline: { control: "select", options: SPACES },
      paddingBlock: { control: "select", options: SPACES },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <Surface tone="accentContainer">
      <Box {...props}>
        <Text msg={fixtureMessages.text.body} />
      </Box>
    </Surface>
  {/snippet}
</Story>

<!-- Padding follows the text direction: the inline start is the right in RTL. -->
<Story name="Logical padding">
  {#snippet template()}
    <Stack gap="300">
      {#each SPACES as space (space)}
        <Surface tone="accentContainer">
          <Box paddingInline={space} paddingBlock="100">
            <Text msg={fixtureMessages.text.short} role="caption" />
          </Box>
        </Surface>
      {/each}
    </Stack>
  {/snippet}
</Story>
