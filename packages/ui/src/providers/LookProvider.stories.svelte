<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Heading from "../foundations/Heading.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Surface from "../foundations/Surface.svelte";
  import Text from "../foundations/Text.svelte";
  import { LOOK_NAMES } from "../context/theme.ts";
  import LookProvider from "./LookProvider.svelte";

  const { Story } = defineMeta({
    title: "Providers/LookProvider",
    component: LookProvider,
    parameters: { status: "beta" },
  });
</script>

<!--
  The three looks in one frame: type families and sizes, radii and the lowest
  elevation level change with the look. Brand surfaces stay the same.
-->
<Story name="Looks">
  {#snippet template()}
    <Stack gap="300">
      {#each LOOK_NAMES as look (look)}
        <LookProvider {look}>
          <Surface level={1} padding="300" radius="lg">
            <Heading level={3} msg={fixtureMessages.text.title} />
            <Text msg={fixtureMessages.text.body} as="p" />
          </Surface>
        </LookProvider>
      {/each}
    </Stack>
  {/snippet}
</Story>
