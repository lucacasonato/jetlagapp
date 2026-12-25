<!--
  A total that counts up to its value (04 §2.8 `motion.countUp`): the digits
  roll from zero over 600 to 900 ms, ease out, in tabular figures. A longer
  total takes the longer time. With reduced motion the final number is there
  at once. Screen readers get the final value in words and never hear the
  numbers in between. `play` false holds it at zero until it turns true, so a
  parent can start it after something else. `onDone` runs when the final
  value is shown.
-->
<script lang="ts">
  import { ZERO } from "@jetlag/time";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextRole, TextTone } from "../foundations/text-roles.ts";
  import { reducedMotion } from "../internal/motion.ts";
  import { countUpMs, countUpValue, easeOut } from "./celebration.ts";

  interface Props {
    value: Temporal.Duration;
    play?: boolean;
    /** Wait this long after `play` before counting. */
    delayMs?: number;
    role?: TextRole;
    tone?: TextTone;
    onDone?: (() => void) | undefined;
  }

  const { value, play = true, delayMs = 0, role = "timerL", tone = "inherit", onDone }: Props = $props();

  const theme = getOptionalThemeContext();
  const reduced = $derived(reducedMotion(theme?.motion ?? "system"));

  let shown = $state<Temporal.Duration>(ZERO);
  let phase = $state<"waiting" | "counting" | "done">("waiting");

  $effect(() => {
    const target = value;
    const instant = reduced;
    if (!play) {
      shown = ZERO;
      phase = "waiting";
      return;
    }
    if (instant) {
      shown = target;
      phase = "done";
      onDone?.();
      return;
    }
    const total = countUpMs(target);
    let frame = 0;
    let begin: number | undefined;
    const step = (now: number) => {
      begin ??= now;
      const t = Math.min(1, (now - begin) / total);
      if (t >= 1) {
        shown = target;
        phase = "done";
        onDone?.();
        return;
      }
      shown = countUpValue(target, easeOut(t));
      frame = requestAnimationFrame(step);
    };
    const wait = setTimeout(() => {
      phase = "counting";
      frame = requestAnimationFrame(step);
    }, delayMs);
    return () => {
      clearTimeout(wait);
      cancelAnimationFrame(frame);
    };
  });
</script>

<span class="count" data-state={phase}>
  <span aria-hidden="true">
    <Text msg={{ key: "game.celebration.total", params: { value: shown } }} {role} {tone} numeric />
  </span>
  <VisuallyHidden>
    <Text msg={{ key: "game.score.value.spoken", params: { value } }} role="body" tone="inherit" />
  </VisuallyHidden>
</span>

<style>
  .count {
    display: inline-flex;
    color: inherit;
  }
</style>
