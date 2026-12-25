<!--
  A visual timeline of one run (04 §5.6): the hiding period, questions and
  answers, curses, pauses and Move windows, the found claim, the score and the
  reveal. It takes the events as the rules projected them for this viewer, so
  it shows the public events and, after the reveal, what the reveal made
  public (marked "Made public at the reveal"). It checks again against the
  rules' visibility table: a hider-only event in its full form never reaches a
  seeker's or a spectator's timeline, whatever the stream held.

  A pause or Move window is one entry with its length, and one that has not
  ended says so. Each entry has an icon, a name, the time of day in the game's
  zone and the time since the run began. Event types the timeline does not
  show are left out.
-->
<script lang="ts">
  import type { ProjectedEvent } from "@jetlag/rules";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import {
    TIMELINE_CATEGORY_KEYS,
    TIMELINE_KIND_KEYS,
    type TimelineEntry,
    timelineEntries,
  } from "./results.ts";

  interface Props {
    events: readonly ProjectedEvent[];
    /** Where the offsets start. Default: the first event shown. */
    startedAt?: Temporal.Instant | undefined;
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    /** The run has been revealed. Without it, a seeker is told hider events come later. */
    revealed?: boolean;
  }

  const { events, startedAt, viewer, revealed = false }: Props = $props();

  const game = getGameContext();
  const messages = getMessagesContext();
  const uid = $props.id();
  const labelId = `${uid}-label`;

  const who = $derived<ViewerRole>(viewer ?? game?.viewerRole ?? "seeker");
  const entries = $derived(timelineEntries(events, { viewer: who, startedAt }));

  function nameOf(entry: TimelineEntry) {
    if (entry.category !== undefined) {
      return {
        key: "game.timeline.entryCategory",
        params: {
          category: messages.resolve({ key: TIMELINE_CATEGORY_KEYS[entry.category] }),
          kind: messages.resolve({ key: TIMELINE_KIND_KEYS[entry.kind] }),
        },
      };
    }
    if (entry.length !== undefined && entry.kind === "paused") {
      return { key: "game.timeline.kind.pausedFor", params: { length: entry.length } };
    }
    if (entry.length !== undefined && entry.kind === "move") {
      return { key: "game.timeline.kind.moveFor", params: { length: entry.length } };
    }
    return { key: TIMELINE_KIND_KEYS[entry.kind] };
  }
</script>

<section class="timeline" aria-labelledby={labelId}>
  <VisuallyHidden as="div">
    <Text id={labelId} msg={{ key: "game.timeline.label" }} role="body" tone="inherit" as="h2" />
  </VisuallyHidden>

  {#if entries.length === 0}
    <EmptyState title={{ key: "game.timeline.empty" }} />
  {:else}
    <ol class="entries">
      {#each entries as entry (entry.id)}
        <li
          class="entry"
          data-kind={entry.kind}
          data-revealed={entry.revealed || undefined}
          data-span={entry.length !== undefined || entry.ongoing || undefined}
        >
          <span class="disc" aria-hidden="true"><Icon name={entry.icon} size="md" /></span>
          <span class="body">
            <span class="name">
              <Text msg={nameOf(entry)} role="bodyStrong" tone="inherit" />
              {#if entry.ongoing && entry.length === undefined}
                <Tag label={{ key: "game.timeline.ongoing" }} tone="warning" icon="time.hourglass" />
              {/if}
              {#if entry.revealed}
                <Tag label={{ key: "game.timeline.revealed" }} tone="info" icon="game.eye" />
              {/if}
            </span>
            <span class="when">
              <Text msg={{ key: "game.timeline.at", params: { at: entry.at } }} role="caption" tone="secondary" numeric />
              <span aria-hidden="true">
                <Text msg={{ key: "game.timeline.offset", params: { offset: entry.offset } }} role="caption" tone="secondary" numeric />
              </span>
              <VisuallyHidden>
                <Text msg={{ key: "game.timeline.offsetSpoken", params: { offset: entry.offset } }} role="caption" tone="inherit" />
              </VisuallyHidden>
            </span>
          </span>
        </li>
      {/each}
    </ol>
  {/if}

  {#if who !== "hider" && !revealed}
    <Text msg={{ key: "game.timeline.hiderOnly" }} role="caption" tone="secondary" as="p" />
  {/if}
</section>

<style>
  .timeline {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    inline-size: 100%;
    max-inline-size: 32rem;
  }

  .entries {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-300);
    padding-block-end: var(--wp-space-400);
    color: var(--wp-sys-text-primary);
  }

  /* The rail runs from one disc to the next. */
  .entry:not(:last-child)::before {
    content: "";
    position: absolute;
    inset-block: var(--wp-size-icon-lg) 0;
    inset-inline-start: calc(var(--wp-size-icon-lg) / 2);
    border-inline-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
  }

  /* A pause or Move window has a dashed rail: time that stretches. */
  .entry[data-span]:not(:last-child)::before {
    border-inline-start-style: dashed;
    border-inline-start-color: var(--wp-sys-status-paused-fg);
  }

  .disc {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .entry[data-revealed] .disc {
    border-style: dashed;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  .name,
  .when {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-200);
  }
</style>
