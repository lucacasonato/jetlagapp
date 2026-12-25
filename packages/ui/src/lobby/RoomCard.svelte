<!--
  A room or game in the Games tab (04 §5.4). The whole card is one button that
  opens the room. Its name is its content, in reading order: the room, the
  status and role, the size and players, the run clock, the time, the winner
  and the badges. (An `aria-label` of our own would fail "label in name": the
  visible words must be in the name.)

  `variant` is `live`, `upcoming` or `past`. A live card shows the run clock
  for the viewer's role (a hider's own time, a seeker's elapsed time; a
  spectator gets none) and, with `paused`, a Paused tag. An upcoming card shows
  when it starts, a past card when it ended and, with `winner`, who won.
  `badges` are the things that need attention: a question waiting, curses in
  play. The caller decides what the viewer may see; the card draws it.

  The run clock and times need a `ClockProvider` above the card.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Card from "../containers/Card.svelte";
  import Tag from "../display/Tag.svelte";
  import Text from "../foundations/Text.svelte";
  import PlayerAvatarStack from "../game/PlayerAvatarStack.svelte";
  import SizePill from "../game/SizePill.svelte";
  import RunClock from "../time/RunClock.svelte";
  import ZonedTime from "../time/ZonedTime.svelte";
  import {
    ROLE_KEYS,
    type RoomCardBadges,
    type RoomCardRole,
    type RoomCardRunClock,
    type RoomCardVariant,
    type RoomCardView,
    type RoomCardWinner,
  } from "./room.ts";

  interface Props {
    variant: RoomCardVariant;
    room: RoomCardView;
    role?: RoomCardRole | undefined;
    /** Live only: the game is paused. */
    paused?: boolean;
    /** Live only. A spectator never gets a run clock. */
    runClock?: RoomCardRunClock | undefined;
    badges?: RoomCardBadges | undefined;
    /** Past only. */
    winner?: RoomCardWinner | undefined;
    /** The viewer's zone, for the second line of a time. Defaults to the device's. */
    viewerTimeZone?: string | undefined;
    onPress: () => void;
  }

  const {
    variant,
    room,
    role,
    paused = false,
    runClock,
    badges,
    winner,
    viewerTimeZone,
    onPress,
  }: Props = $props();

  const STATUS_KEYS: Readonly<Record<RoomCardVariant, string>> = {
    live: "lobby.roomCard.status.live",
    upcoming: "lobby.roomCard.status.upcoming",
    past: "lobby.roomCard.status.past",
  };

  const messages = getMessagesContext();

  const statusKey = $derived(variant === "live" && paused ? "lobby.roomCard.status.paused" : STATUS_KEYS[variant]);
  const clockVisible = $derived(variant === "live" && runClock !== undefined && role !== "spectator");
  const when = $derived(variant === "upcoming" ? room.startsAt : variant === "past" ? room.endedAt : undefined);
  const curses = $derived(badges?.curses ?? 0);
</script>

<span class="card">
  <Card variant={variant === "live" ? "elevated" : "outlined"} {onPress}>
    <span class="body">
      <span class="head">
        <Text msg={room.name} role="headline" maxLines={2} as="span" />
        <span class="tags">
          <Tag
            label={{ key: statusKey }}
            tone={variant === "live" ? (paused ? "warning" : "accent") : "neutral"}
            icon={variant === "live" && paused ? "time.pause" : undefined}
          />
          {#if role !== undefined}
            <Tag label={{ key: ROLE_KEYS[role] }} />
          {/if}
        </span>
      </span>

      <span class="facts">
        <SizePill size={room.size} display="short" tone="outline" />
        <Text msg={{ key: "lobby.roomCard.players", params: { count: room.playerCount } }} role="callout" tone="secondary" as="span" />
        {#if room.players !== undefined && room.players.length > 0}
          <PlayerAvatarStack players={room.players} size="sm" max={4} />
        {/if}
      </span>

      {#if clockVisible && runClock !== undefined}
        <RunClock
          variant={role === "hider" ? "compact" : "seekerView"}
          state={runClock.state}
          elapsed={runClock.elapsed}
          runningSince={runClock.runningSince}
          pauseReason={runClock.pauseReason}
          bonuses={runClock.bonuses}
          viewer={role}
        />
      {/if}

      {#if when !== undefined}
        <span class="when">
          <Text msg={{ key: variant === "upcoming" ? "lobby.roomCard.starts" : "lobby.roomCard.ended" }} role="caption" tone="secondary" as="span" />
          <ZonedTime value={when} {viewerTimeZone} format="datetime" />
        </span>
      {/if}

      {#if winner !== undefined}
        <Text
          msg={{ key: "lobby.roomCard.winner", params: { team: messages.resolve(winner.team), time: winner.time } }}
          role="bodyStrong"
          as="span"
        />
      {/if}

      {#if badges?.pendingQuestion === true || curses > 0}
        <span class="tags">
          {#if badges?.pendingQuestion === true}
            <Tag label={{ key: "lobby.roomCard.questionPending" }} icon="ui.info" tone="info" />
          {/if}
          {#if curses > 0}
            <Tag label={{ key: "lobby.roomCard.curses", params: { count: curses } }} icon="ui.warning" tone="warning" />
          {/if}
        </span>
      {/if}
    </span>
  </Card>
</span>

<style>
  /* Cards in a list are all one width, whatever their content. */
  .card {
    display: block;
    inline-size: 100%;
    max-inline-size: 28rem;
  }

  .body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    text-align: start;
  }

  .head {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .when {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--wp-space-200);
  }
</style>
