<!--
  The Map tab body (controller): picks what the status panel shows from the
  game's snapshot and wires the views to the controller. The map itself is a
  slot until SCR-08.
-->
<script lang="ts">
  import { Stack } from "@jetlag/ui";
  import { getGameRuntime } from "./game-runtime.ts";
  import type { ActionState, DeclareState } from "./controllers/game.ts";
  import HidingPanel from "../views/HidingPanel.svelte";
  import MapTabLayout from "../views/MapTabLayout.svelte";
  import MovePanel from "../views/MovePanel.svelte";
  import PlanningPanel from "../views/PlanningPanel.svelte";
  import RunActions from "../views/RunActions.svelte";
  import SeekingPanel from "../views/SeekingPanel.svelte";
  import StationSheet from "../views/StationSheet.svelte";
  import type {
    ActionView,
    DeclareView,
    EndStateView,
  } from "../views/types.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;

  const snapshot = $derived(runtime.snapshot);
  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);
  const run = $derived(ready?.model.run);

  function declareView(state: DeclareState, declared: string | undefined): DeclareView {
    return {
      declared,
      pending: state.kind === "pending" ? state.stationId : undefined,
      rejected: state.kind === "rejected",
    };
  }

  function actionView(state: ActionState): ActionView {
    return {
      pending: state.kind === "pending",
      rejected: state.kind === "rejected",
    };
  }

  // The end game, a found claim or scoring: that state comes first.
  const ending = $derived(
    ready?.end !== undefined &&
      (ready.end.endGameStarted || ready.end.claim !== undefined ||
        ready.end.settling),
  );

  const declare = $derived(
    ready === undefined ? undefined : declareView(ready.declare, run?.station ?? undefined),
  );
  // A Move window that ended without a station: the old station is not the
  // answer, so none is marked as declared.
  const afterMove = $derived(run?.stationOpen === true && run.zoneLocked);
  const sheetDeclare = $derived(
    afterMove && ready !== undefined ? declareView(ready.declare, undefined) : declare,
  );
  const stationsView = $derived(ready?.stations ?? { kind: "idle" as const });
  const move = $derived(run?.move);
  // The hider owes a station once seeking has started without one, or once a
  // Move window ended without one.
  const sheetOpen = $derived(
    ready?.model.role === "hider" && run?.stationOpen === true,
  );
</script>

{#snippet actions(end: EndStateView)}
  {#if ready !== undefined}
    <RunActions
      role={ready.model.role}
      state={end}
      endGame={actionView(ready.actions.endGame)}
      claim={actionView(ready.actions.claim)}
      onEndGame={() => void controller.declareEndGame()}
      onClaim={() => void controller.claimFound()}
    />
  {/if}
{/snippet}

{#if ready !== undefined && run !== undefined && declare !== undefined}
  <MapTabLayout>
    {#if run.phase === "planning"}
      <PlanningPanel
        role={ready.model.role}
        team={ready.hiderTeam}
        starting={ready.starting}
        onStart={() => void controller.startHiding()}
      />
    {:else if move !== undefined}
      <MovePanel
        role={ready.model.role}
        move={{
          timer: move.timer,
          original: ready.moveNames.original,
          declared: ready.moveNames.declared,
        }}
        stations={stationsView}
        declare={declareView(ready.declare, move.declared ?? undefined)}
        onDeclare={(id) => void controller.declareStation(id)}
        onRetryStations={() => controller.retryStations()}
      />
    {:else if run.phase === "hiding_period"}
      <HidingPanel
        role={ready.model.role}
        team={ready.hiderTeam}
        timer={run.hiding}
        stations={stationsView}
        {declare}
        stationName={ready.stationName}
        onDeclare={(id) => void controller.declareStation(id)}
        onRetryStations={() => controller.retryStations()}
      />
    {:else}
      <Stack gap="500">
        {#if ending && ready.end !== undefined}
          {@render actions(ready.end)}
        {/if}
        <SeekingPanel
          role={ready.model.role}
          clock={run.clock}
          confirming={run.stationOpen}
          confirmUntil={run.confirmUntil}
          startedAt={undefined}
          stationName={ready.stationName}
          quiet={ending}
        />
        {#if !ending && ready.end !== undefined && !run.stationOpen}
          {@render actions(ready.end)}
        {/if}
      </Stack>
    {/if}
  </MapTabLayout>
  <StationSheet
    open={sheetOpen}
    stations={stationsView}
    declare={sheetDeclare ?? declare}
    {afterMove}
    onDeclare={(id) => void controller.declareStation(id)}
    onRetryStations={() => controller.retryStations()}
  />
{/if}
