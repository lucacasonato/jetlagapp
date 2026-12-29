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

<!-- A member of the hider team: both teams, you first, the host, the location anchor and how old each seeker's location is. The hider team's own locations come from the run; a teammate can take over the anchor. -->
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
