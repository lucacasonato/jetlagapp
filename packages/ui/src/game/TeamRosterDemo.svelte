<!--
  Story harness: two teams of the fixture room in a run, seen by a member of
  the hider team (who sees the seekers' locations and can take the anchor) or
  by a seeker (who never sees the hider team's locations). It holds the
  anchor as a screen would.
-->
<script lang="ts">
  import { storyBoard } from "../storydata-game.ts";
  import type { PlayerView, RosterPlayer, RosterView } from "./game.ts";
  import TeamRoster from "./TeamRoster.svelte";

  interface Props {
    view?: "hider" | "seeker";
  }

  const { view = "hider" }: Props = $props();

  const board = storyBoard({ teamSizes: [2, 3], unassigned: 0 });
  const [hiders, seekers] = board.teams;
  // The viewer: the first hider, or the first seeker.
  // svelte-ignore state_referenced_locally
  const viewer = view === "hider" ? hiders!.players[0]!.id : seekers!.players[0]!.id;
  let anchor = $state(hiders!.players[1]!.id);
  const ages = [undefined, 25, 140];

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
      teams: [
        {
          id: hiders!.team.id,
          name: hiders!.team.name.userText,
          slot: hiders!.team.slot,
          role: "hiding",
          members: hiders!.players.map((p, i) => member(p, i, true)),
        },
        {
          id: seekers!.team.id,
          name: seekers!.team.name.userText,
          slot: seekers!.team.slot,
          role: "seeking",
          members: seekers!.players.map((p, i) => member(p, i, false)),
        },
      ],
      canTakeAnchor: view === "hider" && anchor !== viewer,
    };
  });
</script>

<TeamRoster players={roster} onTakeAnchor={() => (anchor = viewer)} />
