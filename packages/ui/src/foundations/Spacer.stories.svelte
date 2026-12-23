<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Inline from "./Inline.svelte";
  import Spacer from "./Spacer.svelte";
  import { SPACES } from "./space.ts";
  import Stack from "./Stack.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Spacer",
    component: Spacer,
    parameters: { status: "beta" },
    argTypes: { size: { control: "select", options: [undefined, ...SPACES] } },
  });
</script>

<!-- Without a size it takes the free space: it pushes the last item to the end. -->
<Story name="Default">
  {#snippet template(args)}
    <Inline wrap={false} align="center" padding="200">
      <Surface tone="sunken" padding="200">
        <Text msg={fixtureMessages.text.short} />
      </Surface>
      <Spacer {...args} />
      <Surface tone="sunken" padding="200">
        <Text msg={fixtureMessages.text.short} />
      </Surface>
    </Inline>
  {/snippet}
</Story>

<Story name="Fixed sizes">
  {#snippet template()}
    <Stack gap="0">
      {#each ["200", "600", "1200"] as const as size (size)}
        <Surface tone="sunken" padding="100">
          <Text msg={fixtureMessages.text.short} role="caption" />
        </Surface>
        <Spacer {size} />
      {/each}
    </Stack>
  {/snippet}
</Story>
