<!--
  The end of a run in the status panel (03 §5.11): the end game, the hider
  saying they were found, the seekers saying they found the hider, and a claim
  that waits for the other side. Saying "found" ends the seeking, so it takes
  a hold (or a swipe on a phone). A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Countdown,
    HoldToConfirm,
    Stack,
    useLook,
  } from "@jetlag/ui";
  import { Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { ActionView, EndStateView } from "./types.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    state: EndStateView;
    endGame: ActionView;
    claim: ActionView;
    onEndGame: () => void;
    onClaim: () => void;
  }

  const { role, state, endGame, claim, onEndGame, onClaim }: Props = $props();

  const look = useLook();
  const gesture = $derived(look.value === "web" ? "hold" : "swipe");
  const claimed = $derived(state.claim !== undefined);
  const ownClaim = $derived(state.claim?.claimant === "own_side");
  const failed = $derived(endGame.rejected || claim.rejected);
</script>

<div data-testid="run-actions" data-role={role}>
  <Stack gap="300" role="group">
    {#if state.settling}
      <div data-testid="settling">
        <Text msg={ref("game.end.settling")} role="body" tone="secondary" />
      </div>
    {:else if claimed && ownClaim}
      <div class="waiting" data-testid="claim-waiting">
        <Text
          msg={ref(
            role === "hider"
              ? "game.end.waiting.fromSeekers"
              : "game.end.waiting.fromHider",
          )}
          role="bodyStrong"
        />
        {#if state.claim !== undefined}
          <Countdown
            kind="generic"
            label={ref("game.end.waiting.timer")}
            deadline={state.claim.timer.deadline}
            startedAt={state.claim.timer.startedAt}
            remainingAtPause={state.claim.timer.remainingAtPause}
            pausedAt={state.claim.timer.pausedAt}
            size="m"
            showLabel
            compact
            calm
          />
        {/if}
      </div>
    {:else if claimed}
      <!-- The other side's claim is answered in the sheet. -->
      <Text msg={ref("game.end.settling")} role="body" tone="secondary" />
    {:else if role !== "spectator"}
      {#if state.endGameStarted}
        <div data-testid="end-game-started">
          <Banner
            tone="warning"
            title={ref(
              role === "hider"
                ? "game.end.hider.started.title"
                : "game.end.seeker.started.title",
            )}
            body={ref(
              role === "hider"
                ? state.endGameSource === "hider_declared"
                  ? "game.end.hider.started.declared"
                  : "game.end.hider.started.computed"
                : "game.end.seeker.started.body",
            )}
          />
        </div>
      {/if}

      {#if state.disputes > 0}
        <div data-testid="found-disputed">
          <Banner
            tone="info"
            title={ref("game.end.disputed", { count: state.disputes })}
          />
        </div>
      {/if}

      {#if failed}
        <Banner tone="danger" title={ref("game.end.rejected")} />
      {/if}

      {#if role === "hider" && !state.endGameStarted}
        <Stack gap="100">
          <!-- Starting the end game cannot be taken back: it is confirmed
               like "found", by a hold or a swipe, with what it means. -->
          <div data-testid="start-end-game">
            <HoldToConfirm
              label={ref("game.end.hider.endGame")}
              variant="primary"
              disabled={endGame.pending}
              hint={gesture === "hold"
              ? ref("game.end.hider.endGameHint.hold")
              : ref("game.end.hider.endGameHint.swipe")}
              fullWidth
              onConfirm={onEndGame}
            />
          </div>
        </Stack>
      {/if}

      <Stack gap="100">
        <div data-testid="claim-found">
          <HoldToConfirm
            label={ref(
              role === "hider"
                ? "game.end.hider.found"
                : "game.end.seeker.found",
            )}
            variant={role === "hider" && state.endGameStarted ? "primary" : "secondary"}
            disabled={claim.pending}
            hint={role === "hider"
              ? gesture === "hold"
                ? ref("game.end.hider.foundHint.hold")
                : ref("game.end.hider.foundHint.swipe")
              : gesture === "hold"
              ? ref("game.end.seeker.foundHint.hold")
              : ref("game.end.seeker.foundHint.swipe")}
            fullWidth
            onConfirm={onClaim}
          />
        </div>
      </Stack>
    {/if}
  </Stack>
</div>

<style>
  .waiting {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    text-align: center;
  }
</style>
