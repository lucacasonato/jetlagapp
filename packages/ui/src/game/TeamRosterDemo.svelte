<!--
  Story harness: the teams of the fixture room in a run, seen by a member of
  the hider team (who sees the seekers' locations and can take the anchor) or
  by a seeker (who never sees the hider team's locations). It holds the
  anchor as a screen would. `scored` gives the teams runs with a result (they
  are ranked then) and `ended` ends the game; `longName` gives the first team a
  name that wraps.
-->
<script lang="ts">
  import { rankTeams, type TeamId } from "@jetlag/rules";
  import { storyBoard } from "../storydata-game.ts";
  import type { ScoreBoardTeam } from "../results/results.ts";
  import type { PlayerView, RosterPlayer, RosterView } from "./game.ts";
  import TeamRoster from "./TeamRoster.svelte";

  interface Props {
    view?: "hider" | "seeker";
    teamSizes?: readonly number[];
    scored?: boolean;
    ended?: boolean;
    longName?: boolean;
  }

  const {
    view = "hider",
    teamSizes = [2, 3],
    scored = false,
    ended = false,
    longName = false,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  const board = storyBoard({ teamSizes, unassigned: 0 });
  const [hiders] = board.teams;
  // The viewer: the first hider, or the first seeker.
  // svelte-ignore state_referenced_locally
  const viewer = view === "hider" ? hiders!.players[0]!.id : board.teams[1]!.players[0]!.id;
  let anchor = $state(hiders!.players[1]?.id ?? hiders!.players[0]!.id);
  const ages = [undefined, 25, 140, 600];

  const roster = $derived.by((): RosterView => {
    const member = (
      p: PlayerView,
      index: number,
      hiding: boolean,
    ): RosterPlayer => {
      const age = ages[index];
      const sees = !hiding || view === "hider";
      return {
        id: p.id,
        name: p.name.userText,
        src: p.src,
        you: p.id === viewer,
        host: hiding && index === 0,
        anchor: hiding && view === "hider" && p.id === anchor,
        location: !sees
          ? { kind: "private" }
          : age === undefined || hiding
          ? { kind: "none" }
          : { kind: "seen", age: Temporal.Duration.from({ seconds: age }) },
      };
    };
    return {
      teams: board.teams.map((entry, index) => ({
        id: entry.team.id,
        name: index === 0 && longName
          ? "The Extraordinarily Long-Named Night Owls of Zürich"
          : entry.team.name.userText,
        slot: entry.team.slot,
        role: index === 0 ? "hiding" : "seeking",
        members: entry.players.map((p, i) => member(p, i, index === 0)),
      })),
      canTakeAnchor: view === "hider" && anchor !== viewer &&
        hiders!.players.length > 1,
    };
  });

  // The last team has hidden once (scored), and so has the second, with a
  // longer run; the others have not played yet.
  const ids = board.teams.map((entry) => entry.team.id as TeamId);
  const runs = $derived(scored
    ? [
      { teamId: ids.at(-1)!, total: Temporal.Duration.from("PT2H10M45S") },
      { teamId: ids[1]!, total: Temporal.Duration.from("PT3H50M12S") },
      ...(ended ? ids.filter((_, i) => i !== 1 && i !== ids.length - 1).map((teamId, i) => ({ teamId, total: Temporal.Duration.from({ hours: 1, minutes: 20 + i * 7 }) })) : []),
    ]
    : []);
  const standings = $derived(rankTeams(ids, runs));
  const scores = $derived(board.teams.map((entry): ScoreBoardTeam => {
    const played = runs.filter((r) => r.teamId === entry.team.id).length;
    return { team: entry.team, runsPlayed: played, runsRemaining: 1 - played };
  }));
</script>

<TeamRoster
  players={roster}
  {standings}
  {scores}
  gameEnded={ended}
  viewer={view}
  onTakeAnchor={() => (anchor = viewer)}
/>
