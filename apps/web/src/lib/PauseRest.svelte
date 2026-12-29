<!--
  The full-screen moments of a multi-day game (controller, 03 §8): the pause
  (G28), the rest between game days (G29) and the start of a day. Like
  StationPrompt they sit over every tab of the game shell, so they work from
  wherever the player is. The rules stop every game intent while the clock is
  stopped, so what the player can do here is the lifecycle's own: say they are
  in position, and for the host, resume or start the day at once.

  Closing one (to read the chat) keeps the game's state as it is. The strip's
  "Paused" or "Rest period" item opens it again.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { DayStartTakeover, PauseOverlay, RestPeriodScreen } from "@jetlag/ui";
  import { clockStateOf } from "@jetlag/rules";
  import type { MsgRef } from "@jetlag/i18n";
  import { ref, fill } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import type { OverrideState } from "./controllers/lifecycle-actions.ts";
  import {
    earlySkip,
    pauseOf,
    questionLeftWhileStopped,
    restOf,
    stoppedKey,
  } from "./controllers/multi-day-model.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const stopped = $derived(
    ready === undefined || ready.ended ? undefined : ready,
  );
  // What waits is frozen while the clock is stopped, so the time it is read
  // at does not matter.
  const left = $derived(
    stopped === undefined
      ? undefined
      : questionLeftWhileStopped(stopped.state, controller.now())?.left,
  );
  const pause = $derived(
    stopped === undefined
      ? undefined
      : pauseOf(stopped.state, stopped.facts, stopped.model, left),
  );
  const rest = $derived(
    stopped === undefined
      ? undefined
      : restOf(stopped.state, stopped.facts, stopped.model, left),
  );
  const key = $derived(
    stopped === undefined ? undefined : stoppedKey(stopped.state.game),
  );
  const closed = $derived(runtime.closedTakeovers);

  const early = $derived(
    rest?.host === true ? earlySkip(rest.nextStart, runtime.now) : undefined,
  );
  const skipped = $derived(
    rest === undefined
      ? []
      : early === undefined
      ? rest.skipped
      : [...rest.skipped, early],
  );

  function notice(state: OverrideState | undefined, refused: MsgRef) {
    if (state === undefined) return undefined;
    if (state.kind === "offline") return ref("error.offline.needs_connection");
    return state.kind === "refused" ? refused : undefined;
  }

  function openChat(): void {
    if (key !== undefined) runtime.takeovers.close(key);
    void goto(fill("/games/:gameId/feed/:channel?", page.params));
  }

  // A day that starts while the viewer waits in the rest gets a short
  // takeover. A day that was already running when the shell opened does not.
  let wasResting = false;
  let started = $state<number | undefined>(undefined);
  $effect(() => {
    if (ready === undefined) return;
    const clock = clockStateOf(ready.state.game);
    if (clock === "resting") {
      wasResting = true;
      started = undefined;
    } else if (wasResting && clock === "active") {
      wasResting = false;
      started = ready.state.game.days.at(-1)?.index;
    }
  });
</script>

{#if pause !== undefined && key !== undefined}
  <PauseOverlay
    open={!closed.has(key)}
    reason={pause.reason}
    note={pause.note}
    pausedBy={pause.pausedBy}
    pausedAt={pause.pausedAt}
    clocks={pause.clocks}
    requirements={pause.requirements}
    resumeRequested={pause.approved}
    host={pause.host}
    notice={notice(ready?.lifecycle.forceResume, ref("game.pause.resumeRefused"))}
    onRequestResume={pause.canApprove
    ? () => void controller.lifecycle.approveResume()
    : undefined}
    onForceResume={pause.host
    ? () => void controller.lifecycle.forceResume()
    : undefined}
    onOpenChat={openChat}
  />
{/if}

{#if rest !== undefined && key !== undefined}
  <RestPeriodScreen
    open={!closed.has(key)}
    day={rest.day}
    startedAt={rest.startedAt}
    nextStart={rest.nextStart}
    clocks={rest.clocks}
    checkOpen
    lines={rest.lines}
    inPosition={rest.inPosition}
    host={rest.host}
    {skipped}
    notice={notice(ready?.lifecycle.startDay, ref("game.rest.refused"))}
    onInPosition={rest.canConfirm
    ? () => void controller.lifecycle.confirmDayStart()
    : undefined}
    onStartDay={rest.host ? () => void controller.lifecycle.startDay() : undefined}
    onOpenChat={openChat}
    onClose={() => runtime.takeovers.close(key)}
  />
{/if}

{#if started !== undefined}
  <DayStartTakeover day={started} onClose={() => (started = undefined)} />
{/if}
