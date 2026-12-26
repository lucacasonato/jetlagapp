<!--
  The plus and minus buttons of Slider and Stepper (04 §5.2). Named by the
  default texts "Increase {label}" and "Decrease {label}".

  `disc` is a round tonal button, 40 px (32 px for `compact`); `half` is one
  half of the iOS joined capsule. The drawn shape is the button's box and the
  hit area reaches out of it to 48 px (Pressable's `hitSlop="outset"`), so
  hover, press and the ripple fill the drawn shape exactly.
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
    shape?: "disc" | "half";
    /** A smaller disc, for the ends of a slider. */
    compact?: boolean;
    onPress: () => void;
  }

  const { direction, subject, disabled = false, shape = "disc", compact = false, onPress }: Props = $props();

  const messages = getMessagesContext();
  const name = $derived(
    controlRef(direction === 1 ? "increase" : "decrease", {
      label: messages.resolve(subject),
    }),
  );
</script>

<span class="step" data-shape={shape} data-compact={compact || undefined} data-disabled={disabled || undefined}>
  <Pressable label={name} radius={shape === "disc" ? "pill" : "none"} hitSlop="outset" iosPress={shape === "half" ? "highlight" : "dim"} {disabled} {onPress}>
    <span class="face"><ControlGlyph name={direction === 1 ? "plus" : "minus"} /></span>
  </Pressable>
</span>

<style>
  .step {
    --wp-pressable-bg: var(--wp-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
    --wp-glyph-size: 18px;
    display: inline-flex;
    flex: none;
    color: var(--wp-on-accent-container);
  }

  .face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 40px;
    block-size: 40px;
  }

  .step[data-compact] .face {
    inline-size: 32px;
    block-size: 32px;
  }

  .step[data-compact] {
    --wp-glyph-size: 16px;
  }

  /* One half of the iOS capsule: the capsule draws the fill and the shape. */
  .step[data-shape="half"] {
    --wp-pressable-bg: transparent;
    --wp-pressable-fg: var(--wp-sys-text-primary);
    --wp-glyph-size: 16px;
    color: var(--wp-sys-text-primary);
  }

  .step[data-shape="half"] .face {
    inline-size: 47px;
    block-size: 32px;
  }

  .step[data-disabled] {
    opacity: 0.4;
  }
</style>
