<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Grid from "./Grid.svelte";
  import { SPACES } from "./space.ts";
  import Stack from "./Stack.svelte";
  import Surface from "./Surface.svelte";
  import Text from "./Text.svelte";

  const TONES = [
    "base",
    "raised",
    "sunken",
    "inverse",
    "accent",
    "accentContainer",
    "success",
    "warning",
    "danger",
    "info",
  ] as const;
  const RADII = ["none", "xs", "sm", "md", "lg", "xl", "card", "pill"] as const;

  const { Story } = defineMeta({
    title: "Foundations/Surface",
    component: Surface,
    parameters: { status: "beta" },
    args: {
      level: 1,
      tone: "raised",
      radius: "md",
      border: "none",
      padding: "400",
    },
    argTypes: {
      level: { control: "radio", options: [0, 1, 2, 3, 4] },
      tone: { control: "select", options: TONES },
      radius: { control: "select", options: RADII },
      border: {
        control: "radio",
        options: ["none", "subtle", "default", "strong"],
      },
      padding: { control: "select", options: SPACES },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    {@const { children: _children, ...props } = args}
    <Surface {...props}>
      <Text msg={fixtureMessages.text.body} tone="inherit" />
    </Surface>
  {/snippet}
</Story>

<!-- Every tone with its own text colour. The text colour comes from the tone. -->
<Story name="Tones">
  {#snippet template()}
    <Grid columns={2} gap="300">
      {#each TONES as tone (tone)}
        <Surface {tone} level={1} padding="300">
          <Text msg={fixtureMessages.text.title} tone="inherit" role="bodyStrong" />
        </Surface>
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- Elevation: a shadow in light, a tint in dark, an edge in sunlight. -->
<Story name="Levels">
  {#snippet template()}
    <Stack gap="400" padding="200">
      {#each [0, 1, 2, 3, 4] as const as level (level)}
        <Surface {level} padding="300">
          <Text msg={fixtureMessages.text.short} tone="inherit" />
        </Surface>
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Radii and borders">
  {#snippet template()}
    <Grid columns={2} gap="300">
      {#each RADII as radius (radius)}
        <Surface {radius} border="default" padding="300" tone="base">
          <Text msg={fixtureMessages.text.short} tone="inherit" />
        </Surface>
      {/each}
      {#each ["subtle", "default", "strong"] as const as border (border)}
        <Surface {border} padding="300" tone="base">
          <Text msg={fixtureMessages.text.short} tone="inherit" />
        </Surface>
      {/each}
    </Grid>
  {/snippet}
</Story>
