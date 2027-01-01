<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import TeamRoster from "./TeamRoster.svelte";
  import TeamRosterDemo from "./TeamRosterDemo.svelte";

  const { Story } = defineMeta({
    title: "Game/TeamRoster",
    component: TeamRoster,
    parameters: { status: "beta" },
  });
</script>

<!-- A member of the hider team before any run is scored: both teams, you first, the host, the location anchor and how old each seeker's location is. The hider team's own locations come from the run; a teammate can take over the anchor. -->
<Story name="HiderView">
  {#snippet template()}
    <TeamRosterDemo view="hider" />
  {/snippet}
</Story>

<!-- A seeker: the hider team's members are listed with no location and no anchor, which a seeker's device never has. -->
<Story name="SeekerView">
  {#snippet template()}
    <TeamRosterDemo view="seeker" />
  {/snippet}
</Story>

<!-- Four teams of several players, two runs scored: the teams are ranked by their best run, and the first team's name wraps. -->
<Story name="Ranked">
  {#snippet template()}
    <TeamRosterDemo view="seeker" teamSizes={[3, 2, 4, 2]} scored longName />
  {/snippet}
</Story>

<!-- The game is over: the winner says so in words. -->
<Story name="GameEnded">
  {#snippet template()}
    <TeamRosterDemo view="hider" teamSizes={[3, 2, 4, 2]} scored ended />
  {/snippet}
</Story>
