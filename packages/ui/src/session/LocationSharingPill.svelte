<!--
  The state of the player's own location sharing, for the game's top bar
  (04 §5.3). The label is always text: "Sharing", "Stale 4m", "Not sharing",
  "Private" (the hider's own view), "Paused", "Buffering offline". The icon
  and the colour back it up and never carry the state alone.

  `age` is how long since the last fix, for `stale`. With `onPress` the pill is
  a button that opens the diagnostics; without it, a plain label.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { SHARING_LOOKS, type SharingState } from "./session.ts";

  interface Props {
    state: SharingState;
    /** Time since the last fix. Shown for `stale`. */
    age?: Temporal.Duration | undefined;
    onPress?: (() => void) | undefined;
  }

  const { state, age, onPress }: Props = $props();

  const look = useLook();
  const appearance = $derived(SHARING_LOOKS[state]);
  const text = $derived(
    state === "stale"
      ? age === undefined
        ? sessionRef("sharingStaleUnknown")
        : sessionRef("sharingStale", { age })
      : sessionRef(appearance.name),
  );
</script>

{#snippet face()}
  <span class="pill">
    <Icon name={appearance.icon} size="sm" />
    <Text msg={text} role="label" tone="inherit" />
  </span>
{/snippet}

<span class="sharing" data-state={state} data-tone={appearance.tone} data-look={look.value}>
  {#if onPress !== undefined}
    <Pressable {onPress} radius="pill">{@render face()}</Pressable>
  {:else}
    {@render face()}
  {/if}
</span>

<style>
  .sharing {
    display: inline-flex;
    max-inline-size: 100%;
    --wp-sharing-bg: var(--wp-sys-surface-sunken);
    --wp-sharing-fg: var(--wp-sys-text-secondary);
    --wp-pressable-fg: var(--wp-sharing-fg);
  }

  .sharing[data-tone="success"] {
    --wp-sharing-bg: var(--wp-sys-status-success-container);
    --wp-sharing-fg: var(--wp-sys-status-success-fg);
  }

  .sharing[data-tone="warning"] {
    --wp-sharing-bg: var(--wp-sys-status-warning-container);
    --wp-sharing-fg: var(--wp-sys-status-warning-fg);
  }

  .sharing[data-tone="danger"] {
    --wp-sharing-bg: var(--wp-sys-status-danger-container);
    --wp-sharing-fg: var(--wp-sys-status-danger-fg);
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: 2rem;
    padding-inline: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sharing-bg);
    color: var(--wp-sharing-fg);
    white-space: nowrap;
  }

  :global([data-theme="sunlight"]) .pill {
    border-color: currentColor;
  }
</style>
