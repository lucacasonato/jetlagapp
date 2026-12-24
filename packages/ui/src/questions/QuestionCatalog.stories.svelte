<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CatalogDemo from "./CatalogDemo.svelte";
  import QuestionCatalog from "./QuestionCatalog.svelte";

  const { Story } = defineMeta({
    title: "Questions/QuestionCatalog",
    component: QuestionCatalog,
    parameters: { status: "beta" },
  });
</script>

<!-- A medium game: Spotty Memory locks Thermometer, Photo is all asked, and one question is blocked by a curse. Press a tile to list its questions. -->
<Story name="Default">
  {#snippet template()}
    <CatalogDemo />
  {/snippet}
</Story>
