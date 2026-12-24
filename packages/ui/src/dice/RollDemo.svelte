<!--
  Story harness for DiceRoller and CoinFlip: a pretend server. "Roll for me"
  starts the wait, "Server answers" delivers a fixed result, and a physical
  entry sets the result at once. "Start again" clears it. Nothing here makes a
  random number.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import CoinFlip from "./CoinFlip.svelte";
  import DiceRoller from "./DiceRoller.svelte";
  import type { CoinSide, RollSource } from "./dice.ts";

  interface Props {
    coin?: boolean;
    /** The result the pretend server delivers. */
    serverResult?: number;
    noEffectOn?: readonly number[];
  }

  const { coin = false, serverResult = 4, noEffectOn = [1, 2] }: Props = $props();

  let result = $state<number | null>(null);
  let side = $state<CoinSide | null>(null);
  let source = $state<RollSource | undefined>(undefined);
  let waiting = $state(false);

  function deliver(): void {
    waiting = false;
    source = "server";
    if (coin) side = serverResult % 2 === 0 ? "heads" : "tails";
    else result = serverResult;
  }

  function reset(): void {
    result = null;
    side = null;
    source = undefined;
    waiting = false;
  }
</script>

<Stack gap="400">
  {#if coin}
    <CoinFlip
      label={cardMessages.coinLabel}
      result={side}
      {source}
      flipping={waiting}
      called="heads"
      onFlip={() => (waiting = true)}
      onEnter={(entered) => {
        side = entered;
        source = "physical";
      }}
    />
  {:else}
    <DiceRoller
      label={cardMessages.dieLabel}
      {result}
      {source}
      rolling={waiting}
      {noEffectOn}
      outcomes={{ 5: cardMessages.reason.endGame }}
      onRoll={() => (waiting = true)}
      onEnter={(face) => {
        result = face;
        source = "physical";
      }}
    />
  {/if}
  <Stack gap="200" align="start">
    <Button label={cardMessages.action.answer} variant="tertiary" onPress={deliver} />
    <Button label={cardMessages.action.reset} variant="tertiary" onPress={reset} />
  </Stack>
  <span data-testid="roll"><Text msg={value(`${coin ? side : result}|${source}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>
