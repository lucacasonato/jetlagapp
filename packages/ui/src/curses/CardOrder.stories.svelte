<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CardOrder from "./CardOrder.svelte";
  import OrderDemo from "./OrderDemo.svelte";

  const { Story } = defineMeta({
    title: "Curses/CardOrder",
    component: CardOrder,
    parameters: { status: "beta" },
  });
</script>

<!-- The top cards of the pile, to put in order with Move up and Move down (Prophet). -->
<Story name="Top four">
  {#snippet template()}
    <OrderDemo />
  {/snippet}
</Story>
