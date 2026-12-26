<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Icon from "../foundations/Icon.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Divider from "./Divider.svelte";

  const { Story } = defineMeta({
    title: "Containers/Divider",
    component: Divider,
    parameters: { status: "beta" },
  });
</script>

<!-- Full width, inset to the text of a row, and vertical between items. -->
<Story name="Default">
  {#snippet template()}
    <Stack gap="400">
      <Stack gap="300">
        <Text msg={displayMessages.card.title} />
        <Divider />
        <Text msg={displayMessages.card.title} />
      </Stack>
      <div class="rows">
        {#each [0, 1, 2] as row (row)}
          <div class="row">
            <Icon name="ui.info" size="md" />
            <Text msg={displayMessages.card.title} />
          </div>
          {#if row < 2}<Divider inset />{/if}
        {/each}
      </div>
      <Inline gap="300">
        <Text msg={displayMessages.card.title} />
        <Divider vertical />
        <Text msg={displayMessages.card.title} />
      </Inline>
    </Stack>
  {/snippet}
</Story>

<style>
  /* The inset is where the text starts: icon (24) and gap (12). */
  .rows {
    --wp-divider-inset: calc(var(--wp-size-icon-md) + var(--wp-space-300));
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
  }
</style>
