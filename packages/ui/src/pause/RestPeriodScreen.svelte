<!--
  The rest period (03 §8.2, G29): "Day 1 is over". It gives the next start in
  the game's time zone with the viewer's time as a second line when it
  differs, a countdown to it, the saved position the player has to be back at
  (a map thumbnail goes in the `position` slot), and the clocks that stopped.
  Chat stays available and the screen can be closed.

  Starting the next day (03 §8.3): from fifteen minutes before the start the
  check opens and each team's line shows who confirmed. "I'm in position"
  confirms for the viewer's team. How far the viewer is from the saved
  position is said in words ("You're 220 m away"). The host can start the day
  at any time. That asks first and lists what it skips (a team that has not
  confirmed, an earlier start), by hold. A daylight-saving change inside the
  rest is noted by the time component.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import HoldToConfirm from "../actions/HoldToConfirm.svelte";
  import Banner from "../feedback/Banner.svelte";
  import FullScreenTakeover from "../flow/FullScreenTakeover.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import ZonedTime from "../time/ZonedTime.svelte";
  import FrozenClocks from "./FrozenClocks.svelte";
  import type { DayStartLine, FrozenClock, PositionCheck } from "./pause.ts";

  interface Props {
    open?: boolean;
    /** The day that ended. */
    day: number;
    startedAt: Temporal.Instant;
    /** The scheduled start of the next day. Without one, the host starts it. */
    nextStart?: Temporal.ZonedDateTime | undefined;
    viewerTimeZone?: string | undefined;
    clocks?: readonly FrozenClock[];
    /** A map thumbnail of the saved position. */
    position?: Snippet | undefined;
    positionLabel?: TextContent | undefined;
    /** The day-start check is open. */
    checkOpen?: boolean;
    lines?: readonly DayStartLine[];
    positionCheck?: PositionCheck;
    /** The viewer confirmed they are in position. */
    inPosition?: boolean;
    host?: boolean;
    /** What a host start skips, in words. */
    skipped?: readonly TextContent[];
    onInPosition?: (() => void) | undefined;
    onStartDay?: (() => void) | undefined;
    onOpenChat?: (() => void) | undefined;
    onClose?: (() => void) | undefined;
    /** Why the last action did not happen (no connection, refused by the server). */
    notice?: TextContent | undefined;
  }

  let {
    open = $bindable(true),
    day,
    startedAt,
    nextStart,
    viewerTimeZone,
    clocks = [],
    position,
    positionLabel,
    checkOpen = false,
    lines = [],
    positionCheck = { state: "unknown" },
    inPosition = false,
    host = false,
    skipped = [],
    onInPosition,
    onStartDay,
    onOpenChat,
    onClose,
    notice,
  }: Props = $props();

  const messages = getMessagesContext();
  let confirming = $state(false);
  let actionsEl = $state<HTMLElement>();
  // The question and its hold are the point of the screen once it is asked:
  // bring them into view, whatever is above.
  $effect(() => {
    if (confirming) actionsEl?.scrollIntoView({ block: "end" });
  });
  const waiting = $derived(lines.filter((line) => line.confirmedBy === undefined));
</script>

<FullScreenTakeover
  bind:open
  kind="rest"
  title={{ key: "game.rest.title", params: { day } }}
  dismissible
  onDismiss={onClose}
>
  <div class="content">
    <section class="next" aria-label={messages.resolve({ key: "game.rest.next" })}>
      <Text msg={{ key: "game.rest.next" }} role="label" tone="secondary" />
      {#if nextStart !== undefined}
        <ZonedTime value={nextStart} {viewerTimeZone} format="datetime" />
        <Countdown kind="gameDay" label={{ key: "game.rest.startsIn" }} deadline={nextStart.toInstant()} size="l" showBasis={false} />
      {:else}
        <Text msg={{ key: "game.rest.noNext" }} role="body" />
      {/if}
    </section>

    {#if position !== undefined}
      <section class="position">
        <Text msg={{ key: "game.rest.position" }} role="headline" as="h2" />
        <div class="thumb">{@render position()}</div>
        {#if positionLabel !== undefined}
          <Text msg={positionLabel} role="callout" tone="secondary" />
        {/if}
        <Text msg={{ key: "game.rest.beBack" }} role="body" />
      </section>
    {/if}

    <section class="frozen">
      <Text msg={{ key: "game.rest.frozen" }} role="headline" as="h2" />
      <FrozenClocks {clocks} reason="rest" pausedAt={startedAt} />
    </section>

    {#if checkOpen}
      <section class="check" aria-label={messages.resolve({ key: "game.rest.check" })}>
        <Text msg={{ key: "game.rest.check" }} role="headline" as="h2" />
        {#if positionCheck.state === "outside"}
          <Text msg={{ key: "game.rest.away", params: { distance: { metres: positionCheck.metres } } }} role="callout" tone="secondary" />
        {:else if positionCheck.state === "within"}
          <Text msg={{ key: "game.rest.within" }} role="callout" tone="secondary" />
        {/if}
        <ul class="lines">
          {#each lines as line (line.id)}
            <li class="line" data-done={line.confirmedBy !== undefined || undefined}>
              <span class="mark"><Icon name={line.confirmedBy !== undefined ? "ui.success" : "time.hourglass"} size="md" /></span>
              <span class="what">
                <Text msg={line.team} role="body" />
                <Text
                  msg={line.confirmedBy === undefined
                  ? { key: "game.rest.waiting" }
                  : line.mine === true && inPosition
                  ? { key: "game.rest.youConfirmed" }
                  : { key: "game.rest.confirmedBy", params: { name: messages.resolve(line.confirmedBy) } }}
                  role="caption"
                  tone="secondary"
                />
              </span>
              {#if line.confirmedBy === undefined && line.onNudge !== undefined}
                <Button label={{ key: "game.rest.nudge" }} variant="secondary" onPress={line.onNudge} />
              {/if}
            </li>
          {/each}
        </ul>
        {#if !inPosition && onInPosition !== undefined}
          <Button
            label={{ key: positionCheck.state === "outside" ? "game.rest.confirmAnyway" : "game.rest.inPosition" }}
            size="lg"
            fullWidth
            onPress={onInPosition}
          />
        {/if}
      </section>
    {/if}

    <div class="actions" bind:this={actionsEl}>
      {#if notice !== undefined}
        <Banner tone="warning" title={notice} />
      {/if}
      {#if host && onStartDay !== undefined}
        {#if !confirming}
          <Button label={{ key: "game.rest.startOpen" }} variant="secondary" size="lg" fullWidth onPress={() => (confirming = true)} />
        {:else}
          <Banner tone="warning" title={{ key: "game.rest.start.title" }} body={{ key: skipped.length > 0 ? "game.rest.start.bodySkips" : "game.rest.start.body" }}>
            {#if skipped.length > 0}
              <ul class="skips">
                {#each skipped as item, index (index)}
                  <li><Text msg={item} role="callout" tone="inherit" /></li>
                {/each}
              </ul>
            {:else if waiting.length > 0}
              <Text msg={{ key: "game.rest.start.waiting", params: { count: waiting.length } }} role="callout" tone="inherit" />
            {/if}
          </Banner>
          <HoldToConfirm
            label={{ key: "game.rest.start.confirm" }}
            size="lg"
            fullWidth
            onConfirm={() => {
              confirming = false;
              onStartDay();
            }}
            onCancel={() => (confirming = false)}
          />
          <Button label={{ key: "game.rest.start.cancel" }} variant="tertiary" onPress={() => (confirming = false)} />
        {/if}
      {/if}
      {#if onOpenChat !== undefined}
        <Button label={{ key: "game.rest.chat" }} variant="tertiary" size="lg" fullWidth onPress={onOpenChat} />
      {/if}
    </div>
  </div>
</FullScreenTakeover>

<style>
  .content {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    inline-size: 100%;
    text-align: start;
  }

  .next,
  .position,
  .frozen,
  .check {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .thumb {
    overflow: hidden;
    border-radius: var(--wp-radius-md);
  }

  .skips {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* One grouped list: a row per team, the nudge at the end. */
  .lines {
    gap: 0;
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-300) var(--wp-space-400);
  }

  .line + .line {
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .mark {
    display: inline-flex;
    color: var(--wp-sys-text-secondary);
  }

  .line[data-done] .mark {
    color: var(--wp-sys-status-success-fg);
  }

  .what {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
