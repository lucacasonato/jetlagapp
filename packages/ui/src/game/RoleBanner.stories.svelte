<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import RoleBanner from "./RoleBanner.svelte";

  const { Story } = defineMeta({
    title: "Game/RoleBanner",
    component: RoleBanner,
    parameters: { status: "beta" },
  });
</script>

<!-- Role and phase. The hider's banner carries the private mark. A seeker only sees the end game when the room announces it. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="200">
      <RoleBanner role="hider" phase="hidingPeriod" runIndex={3} runCount={6} />
      <RoleBanner role="hider" phase="betweenRuns" runIndex={3} runCount={6} />
      <RoleBanner role="hider" phase="seeking" runIndex={3} runCount={6} />
      <RoleBanner role="hider" phase="endGame" runIndex={3} runCount={6} />
      <RoleBanner role="seeker" phase="seeking" runIndex={3} runCount={6} />
      <RoleBanner role="seeker" phase="endGame" runIndex={3} runCount={6} />
      <RoleBanner role="seeker" phase="endGame" runIndex={3} runCount={6} announceEndGame />
      <RoleBanner role="seeker" phase="paused" runIndex={3} runCount={6} />
      <RoleBanner role="spectator" phase="seeking" />
      <RoleBanner role="hider" phase="seeking" compact />
    </Stack>
  {/snippet}
</Story>
