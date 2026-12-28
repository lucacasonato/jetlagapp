<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import TransitPicker from "./TransitPicker.svelte";
  import EditorPanelFrame from "./EditorPanelFrame.svelte";
  import EditorPanelRow from "./EditorPanelRow.svelte";
  import { storyTransit } from "../storydata-editor.ts";

  const { Story } = defineMeta({
    title: "Map/TransitPicker",
    component: TransitPicker,
    parameters: { status: "beta" },
  });

  const ALL = ["rail", "bus", "ferry", "tram", "metro", "light_rail", "monorail", "funicular"] as const;
</script>

<!-- The systems found in Monaco: the bus network (one line taken out) and rail, whose feed is old. One line lit. -->
<Story name="Default">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map, note)}
        {const transit = $derived(storyTransit(map))}
        <TransitPicker
          systems={transit.systems}
          modes={ALL}
          stationCount={64}
          recommended={[30, 100]}
          highlighted={transit.systems[0]?.lines[1]?.id}
          onMode={(m, on) => note(`mode ${m} ${on}`)}
          onSystem={(id, on) => note(`system ${id} ${on}`)}
          onLine={(_system, l, on) => note(`line ${l} ${on}`)}
          onHighlight={(id) => note(`highlight ${id ?? ""}`)}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Buses are off: their lines stay listed, greyed, with the reason, and the count is outside the size's range. -->
<Story name="ModeOff">
  {#snippet template()}
    <EditorPanelFrame>
      {#snippet content(map)}
        <TransitPicker
          systems={storyTransit(map).systems}
          modes={ALL.filter((m) => m !== "bus")}
          stationCount={12}
          recommended={[30, 100]}
        />
      {/snippet}
    </EditorPanelFrame>
  {/snippet}
</Story>

<!-- Loading, failed and nothing found. -->
<Story name="States">
  {#snippet template()}
    <EditorPanelRow>
      <EditorPanelFrame>
        {#snippet content()}
          <TransitPicker systems={[]} modes={ALL} state="loading" />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content(_, note)}
          <TransitPicker systems={[]} modes={ALL} state="error" onRetry={() => note("retry")} />
        {/snippet}
      </EditorPanelFrame>
      <EditorPanelFrame>
        {#snippet content()}
          <TransitPicker systems={[]} modes={ALL} />
        {/snippet}
      </EditorPanelFrame>
    </EditorPanelRow>
  {/snippet}
</Story>
