<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FixtureMapCheck from "./FixtureMapCheck.svelte";

  const { Story } = defineMeta({
    title: "Gallery/Fixture map",
    component: FixtureMapCheck,
    parameters: { status: "draft" },
  });
</script>

<!-- Stations, lines and the time zone of the small synthetic map. -->
<Story name="Small map" />
