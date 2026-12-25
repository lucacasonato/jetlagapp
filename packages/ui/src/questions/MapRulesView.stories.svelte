<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Grid from "../foundations/Grid.svelte";
  import Stack from "../foundations/Stack.svelte";
  import CategoryDefinitionCard from "./CategoryDefinitionCard.svelte";
  import CategoryFeatureList from "./CategoryFeatureList.svelte";
  import MapRulesView from "./MapRulesView.svelte";
  import RulesDemo from "./RulesDemo.svelte";
  import { STORY_MAP_VERSION, storyDefinition, storyDefinitions, storyFeatures } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/MapRulesView",
    component: MapRulesView,
    parameters: { status: "beta" },
  });

  const noop = () => {};
</script>

<!-- What counts for each category on the pinned map. Press a row to open its definition with the examples and the curator's note. -->
<Story name="Ready">
  {#snippet template()}
    <RulesDemo />
  {/snippet}
</Story>

<!-- Loading, offline (read from the device) and outdated (the room pins an older version, read-only). -->
<Story name="States">
  {#snippet template()}
    <Stack gap="600">
      <MapRulesView mapVersion={STORY_MAP_VERSION} categories={[]} state="loading" />
      <MapRulesView mapVersion={STORY_MAP_VERSION} categories={storyDefinitions().slice(0, 2)} state="offline" />
      <MapRulesView mapVersion={STORY_MAP_VERSION} categories={storyDefinitions().slice(0, 2)} state="outdated" latestVersion="14" />
      <MapRulesView mapVersion={STORY_MAP_VERSION} categories={[]} />
    </Stack>
  {/snippet}
</Story>

<!-- The definition card in its three variants, and the read-only feature list. -->
<Story name="Parts">
  {#snippet template()}
    <Grid columns={2} gap="400" minColumn="card">
      <CategoryDefinitionCard definition={storyDefinition("matching")} variant="row" onPress={noop} />
      <CategoryDefinitionCard definition={storyDefinition("matching")} variant="compact" />
      <CategoryDefinitionCard definition={storyDefinition("matching")} variant="full" onShowOnMap={noop} />
      <Stack gap="400">
        <CategoryFeatureList items={storyFeatures()} total={42} variant="compact" onShowOnMap={noop} />
        <CategoryFeatureList items={storyFeatures()} variant="full" highlight="feature-1" />
        <CategoryFeatureList items={[]} />
      </Stack>
    </Grid>
  {/snippet}
</Story>
