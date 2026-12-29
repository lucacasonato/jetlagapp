<!--
  Story harness for RecorderView: one state of the recorder, held still, in a
  box shaped like the composer's field. The animations are stopped at
  `frozenAt` milliseconds so the picture is the same every time.
-->
<script lang="ts">
  import type { RecorderPhase } from "./recorder.ts";
  import RecorderView from "./RecorderView.svelte";

  interface Props {
    phase: RecorderPhase;
    cancel?: number;
    lock?: number;
    seconds?: number;
    level?: number;
    binning?: boolean;
    hint?: boolean;
    paused?: boolean;
    frozenAt?: number;
  }

  const { phase, cancel = 0, lock = 0, seconds = 0, level = 0, binning = false, hint = false, paused = false, frozenAt = 600 }: Props = $props();

  const elapsed = $derived(Temporal.Duration.from({ seconds }));
  const left = $derived(Temporal.Duration.from({ seconds: 300 - seconds }));
  // Speech-like levels: louder words between quiet gaps.
  const bars = Array.from({ length: 48 }, (_, i) => {
    const word = Math.abs(Math.sin(i / 3.1)) * Math.abs(Math.cos(i / 7.3));
    return Math.max(0.12, Math.min(1, 0.15 + word * 0.9));
  });
  const none = () => {};
</script>

<div class="stage">
  <div class="field" data-active={phase !== "idle" || binning || undefined}>
    <span class="placeholder"></span>
    <RecorderView {phase} {cancel} {lock} {elapsed} {left} {level} {bars} {binning} hint={hint ? { key: "feed.recorder.holdHint" } : undefined} {paused} canPause {frozenAt} onDiscard={none} onSend={none} />
  </div>
</div>

<style>
  .stage {
    box-sizing: border-box;
    padding-block-start: calc(var(--wp-size-target-min) * 3);
  }

  .field {
    position: relative;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline-start: var(--wp-space-400);
    border-radius: calc(var(--wp-size-target-min) / 2);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }

  .field[data-active] {
    background: transparent;
    box-shadow: none;
  }

  .placeholder {
    flex: 1;
  }
</style>
