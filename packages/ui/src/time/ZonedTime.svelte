<!--
  A zoned date-time in the room's time zone (04 §5.5): game-day start and end,
  the hard-out, a scheduled resume. Inside a game the value is shown in the
  game's zone. When the viewer's wall clock differs, a second line gives their
  time. The offset comes from the value, so daylight saving is right on any
  date. A day on which the clocks change, and a time that happens twice, get a
  note. The accessible name is one sentence with both times.

  `format="relative"` shows "in 5 minutes" from the clock and the time itself
  as the second line.
-->
<script lang="ts">
  import { requireClockContext } from "../context/clock.ts";
  import { getGameContext } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatRelativeTime } from "../format/formatters.ts";
  import { type DstNote, type ZonedStyle, zonedParts } from "./zoned.ts";

  interface Props {
    value: Temporal.ZonedDateTime;
    /** The viewer's zone. Defaults to the device's. */
    viewerTimeZone?: string | undefined;
    format?: ZonedStyle;
    showSecondary?: "auto" | "always" | "never";
    /** A fixed server time for `relative`, instead of the clock. */
    now?: Temporal.Instant | undefined;
  }

  const {
    value,
    viewerTimeZone,
    format = "datetime",
    showSecondary = "auto",
    now: fixedNow,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const clock = requireClockContext();

  const DST_KEYS: Record<DstNote, string> = {
    forward: "game.zonedTime.dst.forward",
    back: "game.zonedTime.dst.back",
    ambiguous: "game.zonedTime.dst.ambiguous",
  };

  const inRoom = $derived(
    game === undefined ? value : value.withTimeZone(game.timeZone),
  );
  const viewer = $derived(viewerTimeZone ?? Temporal.Now.timeZoneId());
  const parts = $derived(
    zonedParts(
      messages.locale,
      inRoom,
      viewer,
      format === "relative" ? "time" : format,
      showSecondary,
    ),
  );
  const relative = $derived(
    format === "relative"
      ? formatRelativeTime(
        messages.formatContext,
        inRoom.toInstant(),
        fixedNow ?? clock.now(),
      )
      : undefined,
  );

  const primary = $derived(
    relative === undefined
      ? { key: "game.zonedTime.primary", params: { when: parts.when, zone: parts.zone } }
      : { key: "game.zonedTime.relative", params: { relative } },
  );
  const secondary = $derived(
    relative !== undefined
      ? { key: "game.zonedTime.primary", params: { when: parts.when, zone: parts.zone } }
      : parts.viewerWhen === undefined
      ? undefined
      : { key: "game.zonedTime.secondary", params: { when: parts.viewerWhen } },
  );
  const name = $derived(
    parts.viewerWhen === undefined
      ? { key: "game.zonedTime.label", params: { when: parts.when, zone: parts.zone } }
      : {
        key: "game.zonedTime.labelBoth",
        params: { when: parts.when, zone: parts.zone, viewerWhen: parts.viewerWhen },
      },
  );
</script>

<span class="zoned" role="group" aria-label={messages.resolve(name)}>
  <span class="lines" aria-hidden="true">
    <Text msg={primary} role="bodyStrong" numeric as="span" />
    {#if secondary !== undefined}
      <Text msg={secondary} role="callout" tone="secondary" numeric as="span" />
    {/if}
  </span>
  {#if parts.note !== undefined}
    <span class="note">
      <Icon name="ui.info" size="sm" />
      <Text msg={{ key: DST_KEYS[parts.note] }} role="caption" tone="secondary" />
    </span>
  {/if}
</span>

<style>
  .zoned {
    display: inline-flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    max-inline-size: 100%;
  }

  .lines {
    display: flex;
    flex-direction: column;
  }

  .note {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }
</style>
