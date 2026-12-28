<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AnnotationEditor from "./AnnotationEditor.svelte";
  import EditorDemo from "./EditorDemo.svelte";

  const { Story } = defineMeta({
    title: "Map/AnnotationEditor",
    component: AnnotationEditor,
    parameters: { status: "beta" },
  });

  const HERE = [7.4236, 43.7384] as const;
</script>

<!-- A new pin: the note is optional. Save stores it, Cancel drops the pin. -->
<Story name="Pin">
  {#snippet template()}
    <EditorDemo shape={{ kind: "pin", point: HERE, note: null }} />
  {/snippet}
</Story>

<!-- A new label needs its text: Save with nothing written says so. -->
<Story name="Label">
  {#snippet template()}
    <EditorDemo shape={{ kind: "label", point: HERE, text: "" }} />
  {/snippet}
</Story>

<!-- A station mark being edited: the station's name, the five marks, a note, and Delete. -->
<Story name="StationMark">
  {#snippet template()}
    <EditorDemo
      shape={{ kind: "station", stationId: "story", mark: "suspect", note: "Hider likes this one" }}
      stationName="Monte-Carlo"
      existing
    />
  {/snippet}
</Story>

<!-- An area just closed: what it means (a note, ruled out, or where to look next) and a note. Ruled out feeds the elimination as a manual constraint. -->
<Story name="Area">
  {#snippet template()}
    <EditorDemo
      shape={{
        kind: "area",
        purpose: "note",
        ring: [HERE, [7.426, 43.739], [7.425, 43.737]],
        note: null,
      }}
    />
  {/snippet}
</Story>
