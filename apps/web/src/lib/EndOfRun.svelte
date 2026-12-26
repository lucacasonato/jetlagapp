<!--
  What happens to the whole shell when a run ends (controller): the sheet that
  blocks the side that has to confirm a found claim, the move to the run
  summary when a run is scored, and the full-screen end of the game. It sits
  in the shell so that it works from every tab.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { fill, screenForRoute } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import FoundSheet from "../views/FoundSheet.svelte";
  import GameOverTakeover from "../views/GameOverTakeover.svelte";

  const runtime = getGameRuntime();
  const { controller } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const role = $derived(ready?.model.role);
  const claim = $derived(ready?.end?.claim);
  const sheetOpen = $derived(
    claim?.claimant === "other_side" && role !== undefined &&
      role !== "spectator",
  );

  function view(kind: "pending" | "rejected" | "idle" | undefined) {
    return { pending: kind === "pending", rejected: kind === "rejected" };
  }

  // A run that is scored while the shell is open takes everyone to its
  // summary. What was already scored when the shell opened does not.
  let seen: Set<string> | undefined;
  $effect(() => {
    if (ready === undefined) return;
    const ids = ready.summaries.map((s) => s.id);
    if (seen === undefined) {
      seen = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !seen!.has(id));
    for (const id of ids) seen.add(id);
    const latest = fresh.at(-1);
    if (latest === undefined) return;
    void goto(
      `${
        fill("/games/:gameId/runs/:runId", { ...page.params, runId: latest })
      }?celebrate`,
    );
  });

  // The end of the game waits until the last summary has been read.
  let dismissed = $state(false);
  const onSummary = $derived(screenForRoute(page.route.id)?.id === "gameRun");
  const overOpen = $derived(
    ready?.over !== undefined && !dismissed && !onSummary,
  );

  function scoreboard(): void {
    dismissed = true;
    void goto(fill("/games/:gameId/score", page.params));
  }

  function exit(): void {
    dismissed = true;
    void goto("/");
  }
</script>

{#if ready !== undefined && role !== undefined && role !== "spectator"}
  <FoundSheet
    open={sheetOpen}
    answering={role === "hider" ? "hider" : "seeker"}
    timer={claim?.timer}
    confirm={view(ready.actions.confirm.kind)}
    dispute={view(ready.actions.dispute.kind)}
    onConfirm={() => void controller.confirmFound()}
    onDispute={() => void controller.disputeFound()}
  />
{/if}

{#if ready !== undefined}
  <GameOverTakeover
    open={overOpen}
    over={ready.over}
    onScoreboard={scoreboard}
    onExit={exit}
    onDismiss={() => (dismissed = true)}
  />
{/if}
