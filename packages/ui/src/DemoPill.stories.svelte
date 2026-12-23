<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import DemoPill from "./DemoPill.svelte";

  const { Story } = defineMeta({
    title: "Demo/DemoPill",
    component: DemoPill,
    parameters: { status: "draft" },
    args: { variant: "filled", disabled: false },
    argTypes: {
      variant: { control: "radio", options: ["filled", "tinted"] },
      disabled: { control: "boolean" },
    },
  });
</script>

<Story name="Default" />

<!-- Every variant in every state. This is the visual-regression baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <div class="matrix">
      {#each ["filled", "tinted"] as const as variant}
        {#each [false, true] as disabled}
          <DemoPill {variant} {disabled} />
        {/each}
      {/each}
    </div>
  {/snippet}
</Story>

<style>
  .matrix {
    display: grid;
    gap: var(--wp-space-400);
  }
</style>
