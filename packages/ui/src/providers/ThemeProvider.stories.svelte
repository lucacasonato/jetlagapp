<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import Grid from "../foundations/Grid.svelte";
  import Surface from "../foundations/Surface.svelte";
  import Text from "../foundations/Text.svelte";
  import { ROLE_NAMES, THEME_NAMES } from "../context/theme.ts";
  import ThemeProvider from "./ThemeProvider.svelte";

  const { Story } = defineMeta({
    title: "Providers/ThemeProvider",
    component: ThemeProvider,
    parameters: { status: "beta" },
  });

  const THEMES = THEME_NAMES.filter((theme) => theme !== "system");
</script>

<!--
  Every theme with every role. Nested providers override the toolbar: the
  background, the text and the accent all follow the nearest provider.
-->
<Story name="Themes and roles">
  {#snippet template()}
    <Grid columns={3} gap="200">
      {#each THEMES as theme (theme)}
        {#each ROLE_NAMES as role (role)}
          <ThemeProvider {theme} {role} locale="en" look="web">
            <Surface tone="base" padding="200" radius="sm">
              <Text msg={fixtureMessages.text.short} role="bodyStrong" as="div" />
              <Surface tone="accent" padding="100" radius="sm">
                <Text msg={fixtureMessages.text.short} role="caption" tone="inherit" />
              </Surface>
              <Surface tone="accentContainer" padding="100" radius="sm">
                <Text msg={fixtureMessages.text.short} role="caption" tone="inherit" />
              </Surface>
            </Surface>
          </ThemeProvider>
        {/each}
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- Density: glove mode enlarges targets and icons (04 §2.4). -->
<Story name="Density">
  {#snippet template()}
    <Grid columns={2} gap="200">
      {#each ["default", "glove"] as const as density (density)}
        <ThemeProvider {density} locale="en">
          <Surface tone="base" padding="200" radius="sm">
            <Text msg={fixtureMessages.text.short} as="div" />
          </Surface>
        </ThemeProvider>
      {/each}
    </Grid>
  {/snippet}
</Story>

<!-- Direction is set per provider: the text and the layout follow. -->
<Story name="Direction">
  {#snippet template()}
    <Grid columns={2} gap="200">
      {#each ["ltr", "rtl"] as const as dir (dir)}
        <ThemeProvider {dir} locale="en">
          <Surface tone="base" padding="200" radius="sm">
            <Text msg={fixtureMessages.text.body} as="p" />
          </Surface>
        </ThemeProvider>
      {/each}
    </Grid>
  {/snippet}
</Story>
