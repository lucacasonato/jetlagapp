<!--
  A live region (04 §4.3, §5.1). Screen readers speak what is added to it.
  Polite waits for the reader to finish, assertive interrupts. The region is
  visible. Wrap it in VisuallyHidden to keep it for assistive technology
  only. Nothing that ticks belongs in one: timers post thresholds through the
  Announcer instead.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Politeness } from "./announcer.ts";

  interface Props {
    politeness?: Politeness;
    /** Speak the whole region on change, not just what was added. */
    atomic?: boolean;
    children: Snippet;
  }

  const { politeness = "polite", atomic = false, children }: Props = $props();
</script>

<div
  role={politeness === "assertive" ? "alert" : "status"}
  aria-live={politeness}
  aria-atomic={atomic}
  aria-relevant="additions text"
>
  {@render children()}
</div>
