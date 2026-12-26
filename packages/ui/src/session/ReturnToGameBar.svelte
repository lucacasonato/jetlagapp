<!--
  A bar to get back into a game that is running while the player is elsewhere
  in the app (04 §5.3, 03 §3). The whole bar is one button. The game's name is
  on the first line; the state, the clock and what waits are on the second,
  from the same start edge, so the bar stays narrow enough for a phone. Its name is its
  content in reading order: "Return to game", the game, its state (live,
  paused, resting), the run clock, a waiting question and an undelivered
  answer. A screen reader hears the full summary, and nobody has to find the
  state by colour.

  `clock` is the formatted run clock (the RunClock text from DS-06). `delivery`
  marks an intent that has not reached the server yet.

  It sits above the tab bar: the shell sets `--wp-return-bar-offset` to the
  tab bar's inset, and the bar keeps clear of it.
  TODO(DS-05): read the TabBar inset instead of the variable's default of 0.
-->
<script lang="ts">
  import Badge from "../display/Badge.svelte";
  import { useLook } from "../context/look.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import type { TextContent } from "../msg.ts";
  import { RETURN_STATE_MESSAGES, type ReturnState } from "./session.ts";

  interface Props {
    /** The game's name, as the players wrote it. */
    game: TextContent;
    state: ReturnState;
    clock?: TextContent | undefined;
    pendingQuestion?: boolean;
    /** An answer or other intent is not delivered yet. */
    pendingDelivery?: boolean;
    onPress: () => void;
  }

  const {
    game,
    state,
    clock,
    pendingQuestion = false,
    pendingDelivery = false,
    onPress,
  }: Props = $props();

  const look = useLook();
</script>

<div class="bar" data-state={state} data-look={look.value}>
  <Pressable {onPress} radius="inherit" hitSlop="none">
    <span class="row">
      <VisuallyHidden><Text msg={sessionRef("returnOpen")} /></VisuallyHidden>
      <span class="dot" aria-hidden="true"></span>
      <span class="lines">
        <span class="game"><Text msg={game} role="bodyStrong" tone="inherit" /></span>
        <span class="meta">
          <Text msg={sessionRef(RETURN_STATE_MESSAGES[state])} role="footnote" tone="inherit" />
          {#if clock !== undefined}
            <Text msg={clock} role="footnote" tone="inherit" numeric />
          {/if}
          {#if pendingQuestion}
            <Text msg={sessionRef("returnPendingQuestion")} role="footnote" tone="inherit" />
          {/if}
          {#if pendingDelivery}
            <span class="flag">
              <Badge dot tone="danger" />
              <Text msg={sessionRef("returnNotDelivered")} role="footnote" tone="inherit" />
            </span>
          {/if}
        </span>
      </span>
      <span class="chevron"><Icon name="ui.chevronRight" size="md" /></span>
    </span>
  </Pressable>
</div>

<style>
  .bar {
    position: sticky;
    inset-block-end: var(--wp-return-bar-offset, 0px);
    box-sizing: border-box;
    inline-size: 100%;
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  /* iOS and Android float it as a rounded card above the tab bar. */
  .bar[data-look="ios"],
  .bar[data-look="android"] {
    inline-size: calc(100% - var(--wp-space-400));
    margin-inline: auto;
    margin-block-end: var(--wp-space-100);
    border: 0;
    border-radius: var(--wp-radius-lg);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .bar :global(.pressable) {
    display: flex;
    inline-size: 100%;
    text-align: start;
  }

  .row {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-400);
    padding-block: var(--wp-space-200);
    min-inline-size: 0;
  }

  .lines {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: flex-start;
    min-inline-size: 0;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--wp-space-300);
  }

  /* Level with the first line, the game's name. */
  .dot {
    flex: none;
    align-self: flex-start;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    margin-block-start: calc((var(--wp-type-body-strong-line, 1.5rem) - 0.5rem) / 2);
    border-radius: 50%;
    background: var(--wp-sys-status-success-fg);
  }

  .bar[data-state="paused"] .dot,
  .bar[data-state="resting"] .dot {
    background: transparent;
    box-shadow: inset 0 0 0 2px currentColor;
  }

  .game {
    max-inline-size: 100%;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .flag {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .meta > :global(.text) {
    opacity: 0.85;
  }

  .chevron {
    display: inline-flex;
    flex: none;
  }
</style>
