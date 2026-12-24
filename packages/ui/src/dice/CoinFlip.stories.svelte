<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import CoinFlip from "./CoinFlip.svelte";
  import RollDemo from "./RollDemo.svelte";

  const { Story } = defineMeta({
    title: "Dice/CoinFlip",
    component: CoinFlip,
    parameters: { status: "beta" },
  });
</script>

<!-- A pretend server: flip for me, then the server answers; or enter a physical flip. The call was heads. -->
<Story name="Interactive">
  {#snippet template()}
    <RollDemo coin />
  {/snippet}
</Story>

<!-- Every state: waiting, flipping, and results with a right and a wrong call. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <CoinFlip label={cardMessages.coinLabel} result={null} onFlip={() => {}} onEnter={() => {}} />
      <CoinFlip label={cardMessages.coinLabel} result={null} flipping />
      <CoinFlip label={cardMessages.coinLabel} result="heads" source="server" called="heads" />
      <CoinFlip label={cardMessages.coinLabel} result="tails" source="physical" called="heads" />
    </Stack>
  {/snippet}
</Story>
