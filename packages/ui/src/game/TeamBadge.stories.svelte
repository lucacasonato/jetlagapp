<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyBoard } from "../storydata-game.ts";
  import TeamBadge from "./TeamBadge.svelte";

  const { Story } = defineMeta({
    title: "Game/TeamBadge",
    component: TeamBadge,
    parameters: { status: "beta" },
  });
</script>

<!-- Every team slot and role: the mark has a different shape per slot, and the side is written. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    {@const board = storyBoard({ teamSizes: [3, 2, 4, 1, 5, 2], unassigned: 0 })}
    <Stack gap="300" align="start">
      <Inline gap="300" wrap>
        {#each board.teams as entry, index (entry.team.id)}
          <TeamBadge
            name={entry.team.name}
            slot={entry.team.slot}
            memberCount={entry.players.length}
            role={(["hiding", "seeking", "spectating", undefined, "seeking", "hiding"] as const)[index]}
          />
        {/each}
      </Inline>
      <Inline gap="300" wrap>
        {#each board.teams as entry (entry.team.id)}
          <TeamBadge name={entry.team.name} slot={entry.team.slot} memberCount={entry.players.length} size="sm" />
        {/each}
      </Inline>
    </Stack>
  {/snippet}
</Story>
