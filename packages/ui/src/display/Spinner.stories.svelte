<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Spinner from "./Spinner.svelte";

  const { Story } = defineMeta({
    title: "Display/Spinner",
    component: Spinner,
    parameters: { status: "beta" },
    args: { size: "md" },
    argTypes: { size: { control: "radio", options: ["sm", "md", "lg", "xl"] } },
  });
</script>

<Story name="Default" />

<Story name="Sizes">
  {#snippet template()}
    <Inline gap="400" align="center">
      {#each ["sm", "md", "lg", "xl"] as const as size (size)}
        <Spinner {size} label={displayMessages.skeleton.label} />
      {/each}
    </Inline>
  {/snippet}
</Story>
