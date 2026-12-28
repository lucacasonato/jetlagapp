<!--
  The day a run of feed items belongs to (04 §5.6): a small centred pill with
  "Today", "Yesterday" or the weekday and date, the year only when it is not
  this year. In the list it is a heading, so a screen reader can move by day.
  The copy that floats at the top while scrolling is `floating`: drawn only,
  hidden from assistive technology, because the heading is already there.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import { formatDay } from "../format/formatters.ts";
  import { dayLabel } from "./days.ts";

  interface Props {
    day: Temporal.PlainDate;
    /** The viewer's day now. */
    today: Temporal.PlainDate;
    /** The heading level in the screen's outline. */
    level?: 2 | 3 | 4 | 5 | 6;
    floating?: boolean;
  }

  const { day, today, level = 3, floating = false }: Props = $props();

  const messages = getMessagesContext();

  const msg = $derived.by(() => {
    const label = dayLabel(day, today);
    if (label.kind === "today") return { key: "feed.list.dayToday" };
    if (label.kind === "yesterday") return { key: "feed.list.dayYesterday" };
    return {
      key: "feed.list.dayDate",
      params: { date: formatDay(messages.formatContext, day, { year: label.withYear }) },
    };
  });
</script>

{#if floating}
  <div class="day" data-floating="" aria-hidden="true">
    <Text {msg} role="footnote" tone="inherit" numeric />
  </div>
{:else}
  <div class="day" role="heading" aria-level={level} data-day-pill={day.toString()}>
    <time datetime={day.toString()}><Text {msg} role="footnote" tone="inherit" numeric /></time>
  </div>
{/if}

<style>
  /* The same quiet pill as a system line. */
  .day {
    box-sizing: border-box;
    inline-size: fit-content;
    max-inline-size: 100%;
    margin-inline: auto;
    padding: var(--wp-space-050) var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
    text-align: center;
    white-space: nowrap;
  }

  /* Over the messages it needs an edge to read as a layer. */
  .day[data-floating] {
    box-shadow: var(--wp-elevation-1-shadow);
  }
</style>
