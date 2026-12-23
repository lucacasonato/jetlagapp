<!--
  The plus and minus buttons of Slider and Stepper (04 §5.2). Named by the
  default texts "Increase {label}" and "Decrease {label}".
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";

  interface Props {
    direction: 1 | -1;
    /** The name of what is stepped, for the button's name. */
    subject: TextContent;
    disabled?: boolean;
    onPress: () => void;
  }

  const { direction, subject, disabled = false, onPress }: Props = $props();

  const messages = getMessagesContext();
  const name = $derived(
    controlRef(direction === 1 ? "increase" : "decrease", {
      label: messages.resolve(subject),
    }),
  );
</script>

<span class="step">
  <Pressable label={name} radius="pill" {disabled} {onPress}>
    <span class="face"><ControlGlyph name={direction === 1 ? "plus" : "minus"} /></span>
  </Pressable>
</span>

<style>
  .step {
    display: inline-flex;
    flex: none;
    border-radius: var(--wp-radius-pill);
    color: var(--wp-sys-text-primary);
  }

  .face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
  }
</style>
