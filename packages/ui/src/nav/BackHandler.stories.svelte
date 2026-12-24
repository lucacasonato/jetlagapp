<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import BackHandler from "./BackHandler.svelte";
  import BackHandlerDemo from "./BackHandlerDemo.svelte";

  const { Story } = defineMeta({
    title: "Navigation/BackHandler",
    component: BackHandler,
    parameters: { status: "beta" },
  });
</script>

<!--
  A back request goes to an open layer (here a dialog) first, then to the handlers. With
  unsent changes on, the handler says no and the request is `handled`.
-->
<Story name="Default">
  {#snippet template()}
    <BackHandlerDemo />
  {/snippet}
</Story>
