<!--
  Which products a person has unlocked (04 §5.4): the game and Expansion
  Pack 1, each as a tag with a check. With nothing unlocked it says so in words.
  The words are AUTH-04's (`unlock.product.*`, `unlock.state.*`).
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    products: readonly ("base" | "exp1")[];
  }

  const { products }: Props = $props();

  const messages = getMessagesContext();
  const KEYS = { base: "unlock.product.base", exp1: "unlock.product.exp1" } as const;
  const name = $derived({
    key: products.length === 0 ? "unlock.state.locked" : "unlock.state.unlocked",
  });
</script>

<span class="badge" role="group" aria-label={messages.resolve(name)}>
  {#each products as product (product)}
    <Tag label={{ key: KEYS[product] }} icon="ui.check" tone="success" />
  {:else}
    <Text msg={{ key: "unlock.state.locked" }} role="callout" tone="secondary" />
  {/each}
</span>

<style>
  .badge {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100);
  }
</style>
