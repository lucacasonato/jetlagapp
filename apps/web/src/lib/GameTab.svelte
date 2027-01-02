<!--
  The Game tab body (controller, 03 §2.7 G19): the current run first (the
  planning, hiding, Move or seeking panel, with the zone, the timers and the
  newest question), its actions pinned at the bottom (start the end game,
  found), then the day timers and the pause control, the players, the
  standings, the pauses, the run summaries and the way out of the shell (once
  the game is over, the standings and the run summaries come first; the order
  is `GamePanel`'s). The Map tab is
  the map alone. The rest of the tab (schedule, outbox) comes with its own
  tasks.

  The run's newest question and how far the hider is outside their zone come
  from the game's map (`GameRuntime.map`), which the Map tab draws.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { currentRun } from "@jetlag/rules";
  import { Banner, stationNames, Stack } from "@jetlag/ui";
  import { type Component, onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import type { ActionState, DeclareState } from "./controllers/game.ts";
  import { waitingFor } from "./controllers/correction-model.ts";
  import { playersOf } from "./controllers/players-model.ts";
  import {
    pauseDeliveryOf,
    pauseLogOf,
    timersOf,
    zoneNoteOf,
  } from "./controllers/multi-day-model.ts";
  import { zoneDismissal } from "./controllers/zone-dismissal.ts";
  import {
    herePosition,
    stationSearchOf,
  } from "./controllers/station-search.ts";
  import DaysPanel from "../views/DaysPanel.svelte";
  import { fill, questionPath, ref } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import GamePanel from "../views/GamePanel.svelte";
  import GameTabLayout from "../views/GameTabLayout.svelte";
  import HidingPanel from "../views/HidingPanel.svelte";
  import MapNotes from "../views/MapNotes.svelte";
  import MovePanel from "../views/MovePanel.svelte";
  import PauseLog from "../views/PauseLog.svelte";
  import PlanningPanel from "../views/PlanningPanel.svelte";
  import RunActions from "../views/RunActions.svelte";
  import SeekingPanel from "../views/SeekingPanel.svelte";
  import type { ActionView, DeclareView } from "../views/types.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;
  const { app } = getAppContext();

  // The simulated location's entry, for a phone with no keyboard. Only local
  // and staging builds have one (the literal test drops it from production).
  const simulated = import.meta.env.JETLAG_SIMULATED_LOCATION === "1"
    ? app.simulatedLocation
    : undefined;
  let simulation = $state(simulated?.mode ?? "off");
  onMount(() => simulated?.onChange(() => {
    simulation = simulated.mode;
  }));
  // "Skip the hiding period" sits in the same section, with the same gate. It
  // is loaded after the page is up, and only in those builds.
  let SkipHiding = $state.raw<Component>();
  onMount(() => {
    if (
      import.meta.env.JETLAG_SIMULATED_LOCATION === "1" &&
      simulated !== undefined
    ) {
      void import("./SkipHiding.svelte").then((loaded) => {
        SkipHiding = loaded.default;
      });
    }
  });

  // The newest question's age is measured against a clock that moves.
  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const map = $derived(runtime.mapSnapshot);
  const notes = $derived(runtime.annotationsSnapshot);
  const stationNameOf = $derived(
    map.kind === "ready" ? stationNames(map.scene.stations) : new Map(),
  );
  const run = $derived(
    ready?.model.status === "completed" ? undefined : ready?.model.run,
  );
  const runs = $derived(
    (ready?.summaries ?? []).map((s) => ({
      id: s.id,
      index: s.index,
      team: s.team,
      total: s.total,
    })),
  );

  // Every team and its members, with the locations the viewer's map has.
  const players = $derived.by(() => {
    if (ready === undefined) return undefined;
    const record = ready.over === undefined ? currentRun(ready.state) : undefined;
    return playersOf({
      facts: ready.facts,
      run: record === undefined
        ? undefined
        : {
          hiderTeamId: record.hiderTeamId,
          phase: record.phase,
          anchor: record.anchor,
        },
      located: map.kind === "ready" ? map.players : [],
      now: clock,
    });
  });
  let takingAnchor = $state(false);
  async function takeAnchor(): Promise<void> {
    takingAnchor = true;
    try {
      await controller.takeLocationAnchor();
    } finally {
      takingAnchor = false;
    }
  }

  const dismissal = zoneDismissal(app.durable, runtime.controller.gameId);
  // Hidden until the device says whether it was closed before.
  let zoneClosed = $state(true);
  onMount(() => {
    void dismissal.read().then(
      (closed) => (zoneClosed = closed),
      () => (zoneClosed = false),
    );
  });
  const deviceZone = Temporal.Now.timeZoneId();

  const timers = $derived(
    ready === undefined || ready.ended
      ? []
      : timersOf(ready.state.game, ready.facts, runtime.now).header,
  );
  const zone = $derived(
    ready === undefined || zoneClosed || ready.ended
      ? undefined
      : zoneNoteOf(ready.facts.settings.timeZone, deviceZone, runtime.now),
  );
  const canPause = $derived(
    ready !== undefined && !ready.ended && ready.model.clock === "active" &&
      ready.model.role !== "spectator",
  );
  const pause = $derived(
    ready === undefined
      ? "idle" as const
      : pauseDeliveryOf(
        ready.records,
        ready.model.clock !== "active",
        runtime.now,
      ),
  );
  const log = $derived(
    ready === undefined ? [] : pauseLogOf(ready.state.game, ready.facts),
  );

  function declareView(
    state: DeclareState,
    declared: string | undefined,
  ): DeclareView {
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
    ready === undefined
      ? undefined
      : declareView(ready.declare, run?.station ?? undefined),
  );
  const stationsView = $derived(ready?.stations ?? { kind: "idle" as const });
  // The hider's station search: the query, and the nearest stations to this
  // device while nothing is typed.
  let stationQuery = $state("");
  const stationSearch = $derived(
    stationSearchOf({
      stations: stationsView.kind === "ready" ? stationsView.list : [],
      query: stationQuery,
      here: map.kind === "ready" ? herePosition(map.players) : undefined,
    }),
  );
  const move = $derived(run?.move);
  // The run's actions show while seeking, outside a Move window, unless the
  // seekers still wait for the hider's station.
  const showActions = $derived(
    run !== undefined && ready?.end !== undefined &&
      run.phase !== "planning" && run.phase !== "hiding_period" &&
      move === undefined && (ending || !run.stationOpen),
  );
</script>

{#snippet actions()}
  {#if ready?.end !== undefined}
    <RunActions
      role={ready.model.role}
      state={ready.end}
      endGame={actionView(ready.actions.endGame)}
      claim={actionView(ready.actions.claim)}
      onEndGame={() => void controller.declareEndGame()}
      onClaim={() => void controller.claimFound()}
    />
  {/if}
{/snippet}

{#snippet runPanel()}
  {#if ready !== undefined && run !== undefined && declare !== undefined}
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
        search={stationSearch}
        onQuery={(query) => (stationQuery = query)}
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
        search={stationSearch}
        onQuery={(query) => (stationQuery = query)}
        {declare}
        stationName={ready.stationName}
        onDeclare={(id) => void controller.declareStation(id)}
        onRetryStations={() => controller.retryStations()}
      />
    {:else}
      <Stack gap="400">
        {#if map.kind === "ready" && map.outsideZoneM !== undefined}
          <div data-testid="outside-zone">
            <Banner
              tone="warning"
              title={ref("game.map.outsideZone", {
                distance: { metres: map.outsideZoneM },
              })}
            />
          </div>
        {/if}
        <SeekingPanel
          role={ready.model.role}
          clock={run.clock}
          confirming={run.stationOpen}
          confirmUntil={run.confirmUntil}
          startedAt={undefined}
          stationName={ready.stationName}
          quiet={ending}
          latest={map.kind === "ready" ? map.latest : undefined}
          now={clock}
          onOpenQuestion={(id) => void goto(questionPath(page.params, id))}
        />
      </Stack>
    {/if}
    <!-- The seekers' notes on the map: only a seeker's controller has any. -->
    {#if notes.kind === "ready" && ready.model.role === "seeker"}
      <MapNotes
        annotations={notes.annotations}
        selected={notes.selected}
        pending={notes.pending}
        rules={notes.constraints.map((c) => ({
          annotationId: c.annotationId,
          enabled: c.enabled,
        }))}
        stationName={(id) => stationNameOf.get(id)}
        onShow={(id) => {
          runtime.annotations.show(id);
          void goto(fill("/games/:gameId", page.params));
        }}
        onEdit={(id) => {
          runtime.annotations.edit(id);
          void goto(fill("/games/:gameId", page.params));
        }}
        onDelete={(id) => void runtime.annotations.remove(id)}
        onToggle={(id) => runtime.annotations.toggle(id)}
      />
    {/if}
  {/if}
{/snippet}

{#snippet days()}
  {#if ready !== undefined}
    <DaysPanel
      {timers}
      {zone}
      {canPause}
      {pause}
      onDismissZone={() => {
        zoneClosed = true;
        void dismissal.write().catch((error: unknown) => console.error(error));
      }}
      onPause={(reason, note) =>
      void runtime.controller.lifecycle.pause(reason, note)}
      onRetryPause={() => runtime.controller.retryNow()}
    />
  {/if}
{/snippet}

{#snippet testing()}
  {#if SkipHiding !== undefined}<SkipHiding />{/if}
{/snippet}

{#snippet pauses()}
  <PauseLog {log} />
{/snippet}

{#if ready !== undefined}
  <GameTabLayout actions={showActions ? actions : undefined}>
    <GamePanel
      {days}
      {pauses}
      standings={ready.board.standings}
      teams={ready.board.teams}
      gameEnded={ready.over !== undefined}
      {runs}
      run={run === undefined ? undefined : runPanel}
      {players}
      {takingAnchor}
      testing={SkipHiding === undefined ? undefined : testing}
      simulation={simulated === undefined ? undefined : {
        mode: simulation,
        // The click that sets the position is on the map: go there.
        onArm: () => {
          simulated.arm();
          void goto(fill("/games/:gameId", page.params));
        },
        onStop: () => simulated.stop(),
      }}
      onTakeAnchor={() => void takeAnchor()}
      waiting={waitingFor(ready.state, ready.facts, ready.facts.viewer)}
      onOpenCorrections={() =>
      void goto(fill("/games/:gameId/corrections", page.params))}
      onOpenRun={(runId) =>
      void goto(fill("/games/:gameId/runs/:runId", { ...page.params, runId }))}
      onExit={() => void goto("/")}
    />
  </GameTabLayout>
{/if}
