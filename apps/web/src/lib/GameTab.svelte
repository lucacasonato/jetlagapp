<!--
  The Game tab body (controller, 03 §2.7 G19): the standings, the run
  summaries and the way out of the shell. The rest of the tab (schedule,
  players, pause, outbox, rules) comes with its own tasks.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { fill } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import GamePanel from "../views/GamePanel.svelte";

  const runtime = getGameRuntime();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const runs = $derived(
    (ready?.summaries ?? []).map((s) => ({
      id: s.id,
      index: s.index,
      team: s.team,
      total: s.total,
    })),
  );
</script>

{#if ready !== undefined}
  <GamePanel
    standings={ready.board.standings}
    teams={ready.board.teams}
    gameEnded={ready.over !== undefined}
    {runs}
    onOpenRun={(runId) =>
    void goto(fill("/games/:gameId/runs/:runId", { ...page.params, runId }))}
    onExit={() => void goto("/")}
  />
{/if}
