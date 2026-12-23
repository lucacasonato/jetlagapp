<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FormattersDemo from "./FormattersDemo.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Formatters",
    component: FormattersDemo,
    parameters: { status: "beta" },
  });
</script>

<!--
  Change the locale, the game units and the game time zone in the toolbar:
  every value follows. With units set to none the locale picks the units and
  the device picks the time zone.
-->
<Story name="Default" />
