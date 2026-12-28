<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnnotationDemo from "./AnnotationDemo.svelte";
  import StoryMap from "./StoryMap.svelte";
  import { storyAnchor } from "../storydata-map.ts";

  const { Story } = defineMeta({
    title: "Map/AnnotationLayer",
    component: AnnotationDemo,
    parameters: { status: "beta" },
  });

  // Ids of the story annotations (`storyAnnotations`).
  const PIN = "ann_00000000-0000-4000-8000-000000000005";
  const LINE = "ann_00000000-0000-4000-8000-000000000004";
</script>

<!-- Every kind a seeker team draws: a ruled-out area (crosshatched, dashed edge), a focus area, a note area, a freehand line, two pins (one not synced yet, faded), a label, and a station marked each of the five ways. The list under the map says the same in words. -->
<Story name="AllKinds">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <AnnotationDemo {map} listOpen />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A selected pin glows in the focus colour, and the toolbar names it with Edit, Delete and Close. -->
<Story name="Selected">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <AnnotationDemo {map} selected={PIN} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The mouse is over the line: a fainter glow, and the pointer becomes a hand. -->
<Story name="Hovered">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <AnnotationDemo {map} hovered={LINE} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- An area being drawn: four corners, the first one larger because a tap on it closes the area. Undo drops the last corner, Done closes it. -->
<Story name="DrawingArea">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {const [w, s, e, n] = $derived(map.scene.bbox)}
        {const cx = $derived((w + e) / 2)}
        {const cy = $derived((s + n) / 2)}
        <AnnotationDemo
          {map}
          empty
          tool="area"
          draft={{
            tool: "area",
            points: [
              [cx - 0.0015, cy + 0.0008],
              [cx + 0.001, cy + 0.001],
              [cx + 0.0015, cy - 0.0005],
              [cx - 0.0005, cy - 0.001],
            ],
          }}
          camera={{ center: [cx, cy], zoom: 15 }}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The measure tool: tap points and the distance along them shows on the map and in the toolbar, in the room's units. Nothing is stored. -->
<Story name="Measuring">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {const [w, s, e, n] = $derived(map.scene.bbox)}
        {const cx = $derived((w + e) / 2)}
        {const cy = $derived((s + n) / 2)}
        <AnnotationDemo
          {map}
          tool="measure"
          draft={{
            tool: "measure",
            points: [
              [cx - 0.002, cy - 0.0005],
              [cx - 0.0005, cy + 0.0008],
              [cx + 0.0015, cy + 0.0003],
            ],
          }}
          camera={{ center: [cx, cy], zoom: 15 }}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Nothing drawn yet, a station in the middle. Pick a tool: tap to drop a pin or a label, drag to draw a line, tap corners for an area, tap a station to mark it. With the map focused, Enter taps at the cross in the middle. -->
<Story name="Empty">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <AnnotationDemo {map} empty listOpen camera={{ center: storyAnchor(map), zoom: 16 }} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
