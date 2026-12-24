<!--
  A player in the lobby or a list (04 §5.4). It is a row of a `List`: the
  avatar, the name (user text) and tags for what is true of the player: host,
  you, has the game (the unlock), ready or not, offline and the location
  sharing state. Every tag has an icon and a word, so nothing rests on colour.
  `onPress` makes the row a button, for the menu that moves or removes a
  player.
-->
<script lang="ts">
  import Avatar from "../display/Avatar.svelte";
  import Tag from "../display/Tag.svelte";
  import ListItem from "../containers/ListItem.svelte";
  import type { ActionSpec } from "../internal/actions.ts";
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

  const LOCATION_KEYS: Record<LocationSharing, string> = {
    on: "game.player.location.on",
    off: "game.player.location.off",
    unavailable: "game.player.location.unavailable",
  };
</script>

{#snippet leading()}
  <Avatar name={player.name} src={player.src} presence={offline ? "offline" : undefined} {offline} decorative />
{/snippet}

{#snippet tags()}
  <span class="tags">
    {#if you}<Tag label={{ key: "game.player.you" }} tone="accent" />{/if}
    {#if host}<Tag label={{ key: "game.player.host" }} icon="game.host" />{/if}
    {#if owner}<Tag label={{ key: "game.player.unlocked" }} icon="ui.check" tone="success" />{/if}
    {#if ready === true}
      <Tag label={{ key: "game.player.ready" }} icon="ui.success" tone="success" />
    {:else if ready === false}
      <Tag label={{ key: "game.player.notReady" }} icon="time.hourglass" tone="warning" />
    {/if}
    {#if offline}<Tag label={{ key: "game.player.offline" }} icon="sync.cloudOff" />{/if}
    {#if locationSharing !== undefined}
      <Tag
        label={{ key: LOCATION_KEYS[locationSharing] }}
        icon="permission.location"
        tone={locationSharing === "on" ? "info" : "neutral"}
      />
    {/if}
  </span>
{/snippet}

<ListItem title={player.name} {leading} trailing={tags} {onPress} {actions} />

<style>
  .tags {
    display: inline-flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--wp-space-100);
  }
</style>
