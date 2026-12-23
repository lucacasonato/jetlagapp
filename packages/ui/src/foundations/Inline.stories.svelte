<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Inline from "./Inline.svelte";
  import { SPACES } from "./space.ts";
  import Stack from "./Stack.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Inline",
    component: Inline,
    parameters: { status: "beta" },
    args: { gap: "300", align: "center", justify: "start", wrap: true },
    argTypes: {
      gap: { control: "select", options: SPACES },
      align: {
        control: "select",
        options: ["start", "center", "end", "stretch", "baseline"],
      },
      justify: {
        control: "select",
        options: ["start", "center", "end", "between"],
      },
      wrap: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <Inline {...props}>
      {#each [1, 2, 3, 4] as n (n)}
        <Surface tone="accentContainer" padding="300">
          <Text msg={fixtureMessages.text.short} />
        </Surface>
      {/each}
    </Inline>
  {/snippet}
</Story>

<!-- The row follows the text direction and wraps instead of overflowing. -->
<Story name="Wrapping">
  {#snippet template()}
    <Stack gap="400">
      <Inline gap="200" wrap>
        {#each [1, 2, 3, 4, 5, 6] as n (n)}
          <Surface tone="sunken" padding="200">
            <Text msg={fixtureMessages.action.share} />
          </Surface>
        {/each}
      </Inline>
      <Inline gap="200" justify="between">
        <Surface tone="sunken" padding="200">
          <Text msg={fixtureMessages.text.short} />
        </Surface>
        <Surface tone="sunken" padding="200">
          <Text msg={fixtureMessages.text.short} />
        </Surface>
      </Inline>
    </Stack>
  {/snippet}
</Story>
