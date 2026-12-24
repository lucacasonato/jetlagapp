<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Skeleton from "./Skeleton.svelte";

  const { Story } = defineMeta({
    title: "Display/Skeleton",
    component: Skeleton,
    parameters: { status: "beta" },
    args: { shape: "text", lines: 3 },
    argTypes: {
      shape: { control: "radio", options: ["text", "avatar", "card", "map"] },
      lines: { control: "number" },
    },
  });
</script>

<Story name="Default" />

<!-- Every shape. Reduced motion shows flat blocks. -->
<Story name="Shapes">
  {#snippet template()}
    <Stack gap="400">
      <Skeleton shape="text" lines={3} label={displayMessages.skeleton.label} />
      <Inline gap="300"><Skeleton shape="avatar" /><Skeleton shape="avatar" /></Inline>
      <Skeleton shape="card" />
      <Skeleton shape="map" />
    </Stack>
  {/snippet}
</Story>
