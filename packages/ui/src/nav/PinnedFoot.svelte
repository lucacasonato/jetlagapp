<!--
  The actions that stay at the bottom of a screen (04 §3.5). They are drawn in
  the `StackScreen`'s foot, a sibling of its body: the body is the one thing on
  the screen that scrolls, and the foot never moves with it, so a focused field
  scrolls into view above the foot (and above the keyboard, which the foot
  pads for). Where no screen is around (a gallery story, a wide layout with
  `pinned={false}`) the actions follow the content in place.

  Put it wherever the actions belong in the markup; it moves them. A screen
  with two of them keeps the one drawn last.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getScreenFootContext } from "./screen-foot.ts";

  interface Props {
    children: Snippet;
    /** `false`: no pinning, the actions stay in the content. */
    pinned?: boolean;
    /** The widest the actions get, for a screen whose column is narrower than the window: 36 rem or 40 rem. */
    column?: "narrow" | "medium" | undefined;
  }

  const { children, pinned = true, column }: Props = $props();

  const screen = getScreenFootContext();
  const attach = $derived(pinned && screen !== undefined);

  $effect(() => {
    if (!attach) return;
    return screen?.claim(foot);
  });
</script>

{#snippet foot()}
  <div
    class="foot"
    data-pinned={attach || undefined}
    data-column={attach ? column : undefined}
  >
    {@render children()}
  </div>
{/snippet}

{#if !attach}
  {@render foot()}
{/if}

<style>
  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .foot[data-pinned] {
    box-sizing: border-box;
    inline-size: 100%;
    margin-inline: auto;
    padding: var(--wp-space-200) var(--wp-space-400);
  }

  .foot[data-column="narrow"] {
    max-inline-size: 36rem;
  }

  .foot[data-column="medium"] {
    max-inline-size: 40rem;
  }
</style>
