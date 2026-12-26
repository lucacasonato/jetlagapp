<!--
  A player in the lobby or a list (04 §5.4). It is a row of a `List`: the
  avatar, the name (user text) and what is true of the player, in three
  places so a row with many states stays easy to read:

  1. The chip at the end is the one state that matters most right now:
     offline, otherwise ready or not ready (lobby readiness).
  2. A line under the name holds the rest, small, in this order: you, host,
     ready state (when the chip shows offline), has the game (the unlock) and
     the location sharing state. It wraps from the start edge, so a long
     line never leaves a ragged right edge.
  3. The avatar shows presence.

  Every item has an icon and a word, so nothing rests on colour. `onPress`
  makes the row a button, for the menu that moves or removes a player.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import Avatar from "../display/Avatar.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import type { ActionSpec } from "../internal/actions.ts";
  import type { TextContent } from "../msg.ts";
  import type { LocationSharing, PlayerView } from "./game.ts";

  interface Props {
    player: PlayerView;
    host?: boolean;
    you?: boolean;
    /** Has the game (the base or the expansion unlock). */
    owner?: boolean;
    /** Lobby readiness. `undefined` does not show it. */
    ready?: boolean | undefined;
    offline?: boolean;
    locationSharing?: LocationSharing | undefined;
    onPress?: (() => void) | undefined;
    actions?: readonly ActionSpec[];
  }

  const {
    player,
    host = false,
    you = false,
    owner = false,
    ready,
    offline = false,
    locationSharing,
    onPress,
    actions = [],
  }: Props = $props();

  type Tone = "neutral" | "accent" | "success" | "warning" | "info";
  interface Status {
    readonly label: TextContent;
    readonly icon?: IconName;
    readonly tone: Tone;
  }

  const LOCATION_KEYS: Record<LocationSharing, string> = {
    on: "game.player.location.on",
    off: "game.player.location.off",
    unavailable: "game.player.location.unavailable",
  };

  const READY: Status = {
    label: { key: "game.player.ready" },
    icon: "ui.success",
    tone: "success",
  };
  const NOT_READY: Status = {
    label: { key: "game.player.notReady" },
    icon: "time.hourglass",
    tone: "warning",
  };
  const OFFLINE: Status = {
    label: { key: "game.player.offline" },
    icon: "sync.cloudOff",
    tone: "neutral",
  };
  const readiness = $derived(ready === undefined ? undefined : ready ? READY : NOT_READY);

  // The state that matters most is the chip at the end.
  const chip = $derived(offline ? OFFLINE : readiness);
  // The rest, in priority order.
  const details = $derived.by((): Status[] => {
    const list: Status[] = [];
    if (you) list.push({ label: { key: "game.player.you" }, tone: "accent" });
    if (host) list.push({ label: { key: "game.player.host" }, icon: "game.host", tone: "neutral" });
    if (offline && readiness !== undefined) list.push(readiness);
    if (owner) list.push({ label: { key: "game.player.unlocked" }, icon: "ui.check", tone: "neutral" });
    if (locationSharing !== undefined) {
      list.push({
        label: { key: LOCATION_KEYS[locationSharing] },
        icon: "permission.location",
        tone: locationSharing === "on" ? "info" : "neutral",
      });
    }
    return list;
  });
</script>

{#snippet leading()}
  <Avatar name={player.name} src={player.src} presence={offline ? "offline" : undefined} {offline} decorative />
{/snippet}

{#snippet status()}
  {#if chip !== undefined}
    <span class="chip" data-tone={chip.tone}>
      {#if chip.icon !== undefined}<Icon name={chip.icon} size="sm" />{/if}
      <Text msg={chip.label} role="footnote" tone="inherit" />
    </span>
  {/if}
{/snippet}

{#snippet detail()}
  <span class="details">
    {#each details as item, index (index)}
      <span class="item" data-tone={item.tone}>
        {#if item.icon !== undefined}<Icon name={item.icon} size="sm" />{/if}
        <Text msg={item.label} role="footnote" tone="inherit" />
      </span>
    {/each}
  </span>
{/snippet}

<ListItem
  title={player.name}
  {leading}
  detail={details.length > 0 ? detail : undefined}
  trailing={chip === undefined ? undefined : status}
  {onPress}
  {actions}
/>

<style>
  .chip,
  .item {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  /* The chip is the one filled element of the row. */
  .chip {
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    font-weight: 600;
  }

  .chip[data-tone="success"] {
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .chip[data-tone="warning"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .details {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-050) var(--wp-space-300);
  }

  .item[data-tone="accent"] {
    color: var(--wp-accent);
    font-weight: 600;
  }

  .item[data-tone="info"] {
    color: var(--wp-sys-status-info-fg);
  }
</style>
