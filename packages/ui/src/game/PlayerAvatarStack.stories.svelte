<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyBoard } from "../storydata-game.ts";
  import PlayerAvatarStack from "./PlayerAvatarStack.svelte";

  const { Story } = defineMeta({
    title: "Game/PlayerAvatarStack",
    component: PlayerAvatarStack,
    parameters: { status: "beta" },
  });
</script>

<!-- One image for assistive technology, named by the people in it. Overflow becomes "+N". The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    {@const board = storyBoard({ teamSizes: [1, 2, 4, 6], unassigned: 0 })}
    <Stack gap="300" align="start">
      {#each board.teams as entry (entry.team.id)}
        <PlayerAvatarStack players={entry.players} team={entry.team.name} />
      {/each}
      <PlayerAvatarStack players={board.teams[3]?.players ?? []} max={3} size="sm" team={board.teams[3]?.team.name} />
      <PlayerAvatarStack players={[]} />
    </Stack>
  {/snippet}
</Story>
