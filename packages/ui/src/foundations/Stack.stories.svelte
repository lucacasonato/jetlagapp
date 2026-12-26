<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import { SPACES } from "./space.ts";
  import Stack from "./Stack.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Stack",
    component: Stack,
    parameters: { status: "beta" },
    args: { gap: "300", align: "stretch", justify: "start" },
    argTypes: {
      gap: { control: "select", options: SPACES },
      padding: { control: "select", options: SPACES },
      align: {
        control: "select",
        options: ["start", "center", "end", "stretch", "baseline"],
      },
      justify: {
        control: "select",
        options: ["start", "center", "end", "between"],
      },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <Stack {...props}>
      {#each [1, 2, 3] as n (n)}
        <Surface tone="accentContainer" padding="300">
          <Text msg={fixtureMessages.text.short} />
        </Surface>
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- Every gap step. -->
<Story name="Gaps">
  {#snippet template()}
    <Stack gap="600">
      {#each SPACES as gap (gap)}
        <Stack {gap}>
          <Surface tone="accentContainer" padding="100">
            <Text msg={fixtureMessages.text.short} role="caption" />
          </Surface>
          <Surface tone="accentContainer" padding="100">
            <Text msg={fixtureMessages.text.short} role="caption" />
          </Surface>
        </Stack>
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Alignment">
  {#snippet template()}
    <Stack gap="400">
      {#each ["start", "center", "end", "stretch"] as const as align (align)}
        <Stack gap="100" {align}>
          <Surface tone="sunken" padding="200">
            <Text msg={fixtureMessages.text.short} />
          </Surface>
          <Surface tone="sunken" padding="200">
            <Text msg={fixtureMessages.text.title} />
          </Surface>
        </Stack>
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- A Stack inside a padded Stack has no padding or gap of its own: the layout props do not inherit. The inner column sits flush against the tinted box. -->
<Story name="NestedPadding">
  {#snippet template()}
    <Stack padding="600" gap="600">
      <div data-testid="nested-outer">
        <Surface tone="accentContainer">
          <Stack>
            <div data-testid="nested-inner">
              <Text msg={fixtureMessages.text.short} />
            </div>
            <Text msg={fixtureMessages.text.short} />
          </Stack>
        </Surface>
      </div>
    </Stack>
  {/snippet}
</Story>
