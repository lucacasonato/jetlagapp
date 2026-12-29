<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapBasics from "./MapBasics.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";

  const { Story } = defineMeta({
    title: "Map/MapBasics",
    component: MapBasics,
    parameters: { status: "beta" },
  });

  // Author content, as the editor gets it from the draft.
  const TITLE = "Monaco, trains and buses";
  const DESCRIPTION = "The whole principality. Play on weekdays: the buses run less on Sundays.";
  const ZONES = ["Europe/Monaco", "Europe/Paris", "Europe/Zurich", "Asia/Tokyo", "America/New_York"];
</script>

<!-- A new map: only its name. The panel says what a build still needs. -->
<Story name="New">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <MapBasics
          title={TITLE}
          zones={ZONES}
          missing={["region", "timeZone", "border"]}
          onTitle={(t) => note(`title ${t}`)}
          onRegion={(r) => note(`region ${r}`)}
          onTimeZone={(z) => note(`zone ${z}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Filled in. -->
<Story name="Filled">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(_map, note)}
        <MapBasics
          title={TITLE}
          description={DESCRIPTION}
          region="europe/monaco"
          timeZone="Europe/Monaco"
          zones={ZONES}
          onDescription={(d) => note(`description ${d}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>
