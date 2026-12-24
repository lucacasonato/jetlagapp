<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Breadcrumbs from "./Breadcrumbs.svelte";

  const items = [
    { id: "settings", label: displayMessages.crumb.settings, href: "#settings" },
    { id: "maps", label: displayMessages.crumb.maps, onPress: () => {} },
    { id: "map", label: displayMessages.crumb.map },
  ];

  const { Story } = defineMeta({
    title: "Containers/Breadcrumbs",
    component: Breadcrumbs,
    parameters: { status: "beta" },
    args: { items },
  });
</script>

<!-- In a narrow container (a phone frame) it shows only the parent as a back link. -->
<Story name="Default" />
