<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import DiceRoller from "./DiceRoller.svelte";
  import RollDemo from "./RollDemo.svelte";

  const { Story } = defineMeta({
    title: "Dice/DiceRoller",
    component: DiceRoller,
    parameters: { status: "beta" },
  });
</script>

<!-- A pretend server: roll for me, then the server answers; or enter a physical roll. Faces 1 and 2 have no effect. -->
<Story name="Interactive">
  {#snippet template()}
    <RollDemo />
  {/snippet}
</Story>

<!-- Every state: waiting to roll, rolling, a server result, a physical result and a no-effect result. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <DiceRoller label={cardMessages.dieLabel} result={null} onRoll={() => {}} onEnter={() => {}} />
      <DiceRoller label={cardMessages.dieLabel} result={null} rolling />
      <DiceRoller label={cardMessages.dieLabel} result={5} source="server" noEffectOn={[1]} outcomes={{ 5: cardMessages.reason.endGame }} />
      <DiceRoller label={cardMessages.dieLabel} result={3} source="physical" />
      <DiceRoller label={cardMessages.dieLabel} result={1} source="server" noEffectOn={[1]} />
      <DiceRoller label={cardMessages.dieLabel} result={null} onRoll={() => {}} disabled disabledReason={cardMessages.reason.blocking} />
    </Stack>
  {/snippet}
</Story>
