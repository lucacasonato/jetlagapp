<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import UiMessagesDemo from "./UiMessagesDemo.svelte";
  import UiMessagesProvider from "./UiMessagesProvider.svelte";

  const { Story } = defineMeta({
    title: "Providers/UiMessagesProvider",
    component: UiMessagesProvider,
    parameters: { status: "beta" },
  });
</script>

<!-- Switch the locale in the toolbar: every line follows. The last one has no message. -->
<Story name="Default">
  {#snippet template()}
    <UiMessagesDemo />
  {/snippet}
</Story>
