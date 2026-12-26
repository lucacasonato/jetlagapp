<!--
  Playing a powerup from the hand (03 §5.8, G13): the design system's play flow
  for one card. A Duplicate that copies a card which discards first (Discard 1,
  Draw 2) asks for those cards in a second step, in the same sheet. If the
  server refuses the play, an alert says why and the sheet stays. A view:
  props in, callbacks out (V2-17). The sheet stays mounted and opens with
  `plan`, so it leaves the way it came.
-->
<script lang="ts">
  import { Dialog, PowerupPlayFlow, type TextContent } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PlayPlanView } from "./types.ts";

  interface Props {
    /** The card being played. Without it the sheet is closed. */
    plan: PlayPlanView | undefined;
    /** The play is on its way. */
    sending: boolean;
    /** The words for a refused play. */
    failure: TextContent | undefined;
    /** `chosen`: cards to discard, or the card to copy. `discardIds`: a copy's own discards. */
    onPlay: (chosen: readonly string[], discardIds: readonly string[]) => void;
    onCancel: () => void;
    onDismissFailure: () => void;
  }

  const { plan, sending, failure, onPlay, onCancel, onDismissFailure }:
    Props = $props();

  // What the sheet shows while it closes.
  let last = $state<PlayPlanView | undefined>(undefined);
  $effect.pre(() => {
    if (plan !== undefined) last = plan;
  });
  const shown = $derived(plan ?? last);

  let open = $state(false);
  let chosen = $state<readonly string[]>([]);
  let step = $state(0);
  let copyTarget = $state<string | undefined>(undefined);

  // A play starts clean.
  let wasOpen = false;
  $effect.pre(() => {
    const now = plan !== undefined;
    if (now && !wasOpen) {
      chosen = [];
      step = 0;
      copyTarget = undefined;
    }
    wasOpen = now;
    open = now;
  });

  let failureOpen = $state(false);
  $effect.pre(() => {
    failureOpen = failure !== undefined;
  });

  const copy = $derived(
    copyTarget === undefined ? undefined : shown?.copies?.[copyTarget],
  );
  // A copy of a card that discards first goes on to choose those cards.
  const second = $derived(copy?.choice);

  function play(ids: readonly string[]): void {
    if (shown === undefined) return;
    if (second !== undefined && copyTarget !== undefined) {
      onPlay([copyTarget], ids);
      return;
    }
    if (shown.effect === "duplicate") {
      const target = ids[0];
      if (target === undefined) return;
      if (shown.copies?.[target]?.choice !== undefined) {
        copyTarget = target;
        chosen = [];
        step = 0;
        return;
      }
      onPlay([target], []);
      return;
    }
    onPlay(ids, []);
  }
</script>

{#if shown !== undefined}
    <PowerupPlayFlow
      bind:open
      bind:chosen
      bind:step
      card={shown.card}
      effect={second === undefined ? shown.effect : "discardDraw"}
      hand={second === undefined ? shown.hand : second.cards}
      choice={second === undefined ? shown.choice : second}
      moveWindow={second === undefined ? shown.moveWindow : undefined}
      playing={sending}
      onPlay={play}
      {onCancel}
    />
{/if}

<Dialog
  bind:open={failureOpen}
  title={ref("game.hand.playFailed.title")}
  body={failure}
  actions={[{
    label: ref("common.action.gotIt"),
    cancel: true,
    onPress: onDismissFailure,
  }]}
  onDismiss={onDismissFailure}
/>
