<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Grid from "./Grid.svelte";
  import { SPACES } from "./space.ts";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Grid",
    component: Grid,
    parameters: { status: "beta" },
    args: { columns: 2, gap: "300" },
    argTypes: {
      columns: { control: { type: "range", min: 1, max: 4, step: 1 } },
      gap: { control: "select", options: SPACES },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <Grid {...props}>
      {#each [1, 2, 3, 4, 5] as n (n)}
        <Surface tone="accentContainer" padding="300">
          <Text msg={fixtureMessages.text.short} />
        </Surface>
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- Long words stay inside their column. -->
<Story name="Long words">
  {#snippet template()}
    <Grid columns={2} gap="200">
      {#each [1, 2, 3, 4] as n (n)}
        <Surface tone="sunken" padding="200">
          <Text msg={fixtureMessages.text.long} />
        </Surface>
      {/each}
    </Grid>
  {/snippet}
</Story>
