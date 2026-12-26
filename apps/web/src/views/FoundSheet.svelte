<!--
  "They say you found them" (03 §5.11, G23): blocks the side that has to
  confirm a found claim. Either confirm or say not yet; with no answer the
  claim stands after two minutes of game time. A view: props in, callbacks out
  (V2-17).
-->
<script lang="ts">
  import { Button, Countdown, Sheet, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { ActionView, TimerView } from "./types.ts";

  interface Props {
    open: boolean;
    /** Who has to answer: the hider's side or the seekers. */
    answering: "hider" | "seeker";
    timer: TimerView | undefined;
    confirm: ActionView;
    dispute: ActionView;
    onConfirm: () => void;
    onDispute: () => void;
  }

  const { open, answering, timer, confirm, dispute, onConfirm, onDispute }:
    Props = $props();

  const busy = $derived(confirm.pending || dispute.pending);
</script>

<Sheet
  {open}
  title={ref(
    answering === "hider"
      ? "game.found.sheet.fromSeekers.title"
      : "game.found.sheet.fromHider.title",
  )}
  blocking
  dismissible={false}
>
  <div data-testid="found-sheet" data-answering={answering}>
    <Stack gap="400">
      <Text
        msg={ref(
          answering === "hider"
            ? "game.found.sheet.fromSeekers.body"
            : "game.found.sheet.fromHider.body",
        )}
        role="body"
        tone="secondary"
      />
      {#if timer !== undefined}
        <div class="timer">
          <Countdown
            kind="generic"
            label={ref("game.found.sheet.timer")}
            deadline={timer.deadline}
            startedAt={timer.startedAt}
            remainingAtPause={timer.remainingAtPause}
            pausedAt={timer.pausedAt}
            size="m"
            showLabel
            compact
            calm
          />
        </div>
      {/if}
      <Stack gap="200">
        <div data-testid="confirm-found">
          <Button
            label={ref("game.found.sheet.confirm")}
            loading={confirm.pending}
            disabled={busy}
            fullWidth
            onPress={onConfirm}
          />
        </div>
        <div data-testid="dispute-found">
          <Button
            label={ref("game.found.sheet.dispute")}
            variant="secondary"
            loading={dispute.pending}
            disabled={busy}
            fullWidth
            onPress={onDispute}
          />
        </div>
      </Stack>
    </Stack>
  </div>
</Sheet>

<style>
  .timer {
    display: flex;
    justify-content: center;
    text-align: center;
  }
</style>
