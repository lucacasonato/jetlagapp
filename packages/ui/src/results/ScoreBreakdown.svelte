<!--
  How a run's score was made (04 §5.9.11; 01 §7.1). A table with header cells,
  one row for each term of the rules' formula, in the formula's order
  (`SCORE_TERMS`): hiding time, Seventh Seal, base time, the cards in hand,
  Tiny Home, the hand bonus, awards and the total. Terms that are zero are left
  out. Under a row sit the lines that make it up: the pauses that were not
  counted, each card and what it is worth, each award. Numbers are tabular and
  the total is the sum line.

  Who sees what: the hider's side sees every term. Everyone else sees only
  the public part until the run is revealed (01 §9), whatever is passed in:
  the hand collapses into one row that says it is hidden, and the total reads
  "So far". `previous` is the score before a correction: every term that
  changed shows what it was, in words, so the change does not rest on colour.

  `celebrate` plays the run-end motion: the rows cut in one by one, then the
  total counts up (`motion.countUp`). With reduced motion the final numbers are
  there at once. Seat the table under a heading; it has a hidden caption.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { reducedMotion } from "../internal/motion.ts";
  import type { TextContent } from "../msg.ts";
  import { PAUSE_REASON_KEYS } from "../time/countdown.ts";
  import type { PauseInterval } from "../time/runclock.ts";
  import { celebrationPlan } from "./celebration.ts";
  import CountUp from "./CountUp.svelte";
  import {
    AWARD_KEYS,
    type AwardLine,
    breakdownRows,
    type BreakdownRow,
    type HandLine,
    handHidden,
    scoreTotal,
    splitAwards,
    TERM_KEYS,
    tinyCasts,
    visibleScore,
    wholeSeconds,
    type ScoreView,
  } from "./results.ts";

  interface Props {
    score: ScoreView;
    /** The score before a correction. */
    previous?: ScoreView | undefined;
    hand?: readonly HandLine[];
    awards?: readonly AwardLine[];
    /** Pauses and Move windows that were taken off the hiding time. */
    pauses?: readonly PauseInterval[];
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    /** The run has been revealed (`RunRevealed`). */
    revealed?: boolean;
    /** Keep terms that are zero. */
    showAll?: boolean;
    celebrate?: boolean;
    onCelebrated?: (() => void) | undefined;
    /** More rows under the total, in the same card (counts, for example). */
    footer?: Snippet | undefined;
  }

  const {
    score,
    previous,
    hand = [],
    awards = [],
    pauses = [],
    viewer,
    revealed = false,
    showAll = false,
    celebrate = false,
    onCelebrated,
    footer,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();
  const theme = getOptionalThemeContext();

  const who = $derived<ViewerRole>(viewer ?? game?.viewerRole ?? "seeker");
  const seen = $derived(visibleScore(who, revealed, score));
  const before = $derived(previous === undefined ? undefined : visibleScore(who, revealed, previous));
  const rows = $derived(breakdownRows(seen, { previous: before, showAll }));
  const lacksHand = $derived(handHidden(seen));
  const closed = $derived(pauses.filter((p) => p.end !== undefined));
  const pauseTotal = $derived(
    closed.reduce((sum, p) => sum.add(p.end!.since(p.start)), Temporal.Duration.from({ seconds: 0 })),
  );
  const split = $derived(splitAwards(awards));
  const casts = $derived(seen.tinyMultiplier === undefined ? 0 : tinyCasts(seen.tinyMultiplier));

  type Line = {
    readonly id: string;
    readonly text: TextContent;
    readonly value?: Temporal.Duration | undefined;
  };

  function linesOf(row: BreakdownRow): Line[] {
    switch (row.term) {
      case "hiderClock":
        return closed.length === 0 ? [] : [
          { id: "pauses", text: { key: "game.score.pauses", params: { count: closed.length, total: wholeSeconds(pauseTotal) } } },
          ...closed.map((p, i) => ({
            id: `pause-${i}`,
            text: {
              key: "game.score.pause.line",
              params: { reason: messages.resolve({ key: PAUSE_REASON_KEYS[p.reason] }), length: wholeSeconds(p.end!.since(p.start)) },
            },
          })),
        ];
      case "seventhSeal":
        return split.seals.map((a) => ({
          id: a.id,
          text: { key: "game.score.line.seal", params: { at: wholeSeconds(a.amount) } },
        }));
      case "handFixed":
        return hand.filter((c) => c.kind === "fixed").map((c) => ({ id: c.id, text: c.name, value: c.value }));
      case "handPct":
        return hand.filter((c) => c.kind === "percent").map((c) => ({
          id: c.id,
          text: {
            key: "game.score.line.percent",
            params: { name: messages.resolve(c.name), share: (c.percent ?? 0) / 100 },
          },
          value: c.value,
        }));
      case "duplicate":
        return hand.filter((c) => c.kind === "duplicate").map((c) => ({
          id: c.id,
          text: c.copies === undefined
            ? { key: "game.score.line.copiesNone", params: { name: messages.resolve(c.name) } }
            : { key: "game.score.line.copies", params: { name: messages.resolve(c.name), copies: messages.resolve(c.copies) } },
          value: c.value,
        }));
      case "tinyMultiplier":
        return casts === 0 ? [] : [{ id: "casts", text: { key: "game.score.line.tinyCasts", params: { casts } } }];
      case "awards":
        return split.other.map((a) => ({
          id: a.id,
          text: a.label ?? { key: AWARD_KEYS[a.source.kind] },
          value: a.amount,
        }));
      default:
        return [];
    }
  }

  const shown = $derived(
    rows.map((row) => ({ row, lines: lacksHand && row.group === "hand" ? [] : linesOf(row) })),
  );
  const rowCount = $derived(shown.reduce((n, entry) => n + 1 + entry.lines.length, 0));
  const reduced = $derived(reducedMotion(theme?.motion ?? "system"));
  const plan = $derived(celebrationPlan(rowCount, wholeSeconds(scoreTotal(seen)), reduced));
  const cut = $derived(celebrate && !reduced);

  /** The row after each earlier row and its lines, for the cut-in delay. */
  const delays = $derived.by(() => {
    const out: { row: number; lines: number[] }[] = [];
    let n = 0;
    for (const entry of shown) {
      const row = plan.rowDelays[n++] ?? 0;
      out.push({ row, lines: entry.lines.map(() => plan.rowDelays[n++] ?? 0) });
    }
    return out;
  });

  const isTotal = (row: BreakdownRow) => row.term === "total";
</script>

{#snippet duration(value: Temporal.Duration, add: boolean, emphasis: "line" | "plain" | "strong" | "total")}
  <span aria-hidden="true">
    <Text
      msg={{ key: add ? "game.score.value.add" : "game.score.value", params: { value: wholeSeconds(value) } }}
      role={emphasis === "total" ? "timerM" : emphasis === "strong" ? "bodyStrong" : emphasis === "line" ? "callout" : "body"}
      tone="inherit"
      numeric
    />
  </span>
  <VisuallyHidden>
    <Text
      msg={{ key: add ? "game.score.value.addSpoken" : "game.score.value.spoken", params: { value: wholeSeconds(value) } }}
      role="body"
      tone="inherit"
    />
  </VisuallyHidden>
{/snippet}

{#snippet was(value: Temporal.Duration | number)}
  {#if typeof value === "number"}
    <span class="was">
      <Text msg={{ key: "game.score.was.factor", params: { factor: value } }} role="caption" tone="secondary" numeric />
    </span>
  {:else}
    <span class="was">
      <span aria-hidden="true">
        <Text msg={{ key: "game.score.was", params: { was: wholeSeconds(value) } }} role="caption" tone="secondary" numeric />
      </span>
      <VisuallyHidden>
        <Text msg={{ key: "game.score.was.spoken", params: { was: wholeSeconds(value) } }} role="caption" tone="inherit" />
      </VisuallyHidden>
    </span>
  {/if}
{/snippet}

<div class="frame" data-celebrate={cut || undefined}>
  <table class="breakdown" data-hand={lacksHand ? "hidden" : "shown"}>
    <caption>
      <VisuallyHidden><Text msg={{ key: "game.score.table.caption" }} role="body" tone="inherit" /></VisuallyHidden>
    </caption>
    <thead>
      <tr>
        <th scope="col"><VisuallyHidden><Text msg={{ key: "game.score.table.term" }} role="body" tone="inherit" /></VisuallyHidden></th>
        <th scope="col"><VisuallyHidden><Text msg={{ key: "game.score.table.time" }} role="body" tone="inherit" /></VisuallyHidden></th>
      </tr>
    </thead>
    <tbody>
      {#each shown as { row, lines }, index (row.term)}
        <tr
          class="term"
          data-term={row.term}
          data-role={row.role}
          data-changed={row.was !== undefined || undefined}
          data-cut={cut || undefined}
          style:--wp-cut-delay={delays[index]?.row ?? 0}
        >
          <!-- A hidden value is words, not a number: the row spans both
               columns and says so under the term's name. -->
          <th scope="row" colspan={row.value === undefined ? 2 : undefined}>
            <Text
              msg={{ key: row.partial ? "game.score.term.totalPartial" : TERM_KEYS[row.term] }}
              role={isTotal(row) ? "title3" : row.role === "subtotal" ? "bodyStrong" : "body"}
              tone="inherit"
            />
            {#if row.value === undefined}
              <span class="hidden-value">
                <Icon name="ui.lock" size="sm" />
                <Text msg={{ key: "game.score.hidden.value" }} role="callout" tone="secondary" />
              </span>
            {/if}
          </th>
          {#if row.value !== undefined}
          <td>
            {#if typeof row.value === "number"}
              <span aria-hidden="true">
                <Text msg={{ key: "game.score.factor", params: { factor: row.value } }} role="body" tone="inherit" numeric />
              </span>
              <VisuallyHidden>
                <Text msg={{ key: "game.score.factor.spoken", params: { factor: row.value } }} role="body" tone="inherit" />
              </VisuallyHidden>
            {:else if isTotal(row) && celebrate}
              <CountUp
                value={wholeSeconds(row.value)}
                delayMs={plan.countStartMs}
                role="timerM"
                onDone={onCelebrated}
              />
            {:else}
              {@render duration(row.value, row.role === "part" && row.term !== "hiderClock", row.role === "total" ? "total" : row.role === "subtotal" ? "strong" : "plain")}
            {/if}
            {#if row.was !== undefined}
              {@render was(row.was)}
            {/if}
          </td>
          {/if}
        </tr>
        {#each lines as line, lineIndex (line.id)}
          <tr
            class="line"
            data-of={row.term}
            data-cut={cut || undefined}
            style:--wp-cut-delay={delays[index]?.lines[lineIndex] ?? 0}
          >
            <!-- A note with no value takes the whole width. -->
            <th scope="row" colspan={line.value === undefined ? 2 : undefined}>
              <Text msg={line.text} role="callout" tone="secondary" />
            </th>
            {#if line.value !== undefined}
              <td>{@render duration(line.value, true, "line")}</td>
            {/if}
          </tr>
        {/each}
      {/each}
    </tbody>
  </table>
  {#if footer !== undefined}
    <div class="footer">{@render footer()}</div>
  {/if}
</div>

<style>
  /* The breakdown sits on its own card, like a receipt, so it reads as one
     object and not as loose rows on the page. */
  .frame {
    box-sizing: border-box;
    inline-size: 100%;
    padding-block-start: var(--wp-space-200);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    overflow: hidden;
  }

  .footer {
    padding: var(--wp-space-100) var(--wp-space-400) var(--wp-space-200);
    border-block-start: 1px solid var(--wp-sys-border-default);
  }

  .breakdown {
    inline-size: 100%;
    /* Separate, so each rule belongs to its row and hides with it while the
       rows cut in. */
    border-collapse: separate;
    border-spacing: 0;
    color: var(--wp-sys-text-primary);
  }

  th,
  td {
    padding: var(--wp-space-100) var(--wp-space-400);
    vertical-align: baseline;
  }

  th {
    padding-inline-end: var(--wp-space-200);
  }

  td {
    padding-inline-start: 0;
  }

  th {
    text-align: start;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }

  /* The value column is as narrow as its widest value; the labels get the
     rest of the width. */
  td {
    inline-size: 1%;
    text-align: end;
    white-space: nowrap;
  }

  .term:not(:first-child) th,
  .term:not(:first-child) td {
    padding-block-start: var(--wp-space-200);
  }

  .line th {
    padding-inline-start: var(--wp-space-800);
    padding-block: 0 var(--wp-space-050);
  }

  .line td {
    padding-block: 0 var(--wp-space-050);
    color: var(--wp-sys-text-secondary);
  }

  /* The sum lines: a rule above a subtotal, a heavier one above the total. */
  .term[data-role="subtotal"] th,
  .term[data-role="subtotal"] td {
    border-block-start: 1px solid var(--wp-sys-border-default);
  }

  /* The total is the last row: the same light rule as a subtotal, larger type. */
  .term[data-role="total"] th,
  .term[data-role="total"] td {
    border-block-start: 1px solid var(--wp-sys-border-default);
    padding-block: var(--wp-space-300);
  }

  .term[data-role="total"] th {
    vertical-align: middle;
  }

  /* A term that a correction changed, marked by a bar and by "Was". */
  .term[data-changed] th {
    border-inline-start: var(--wp-border-frame-card) solid var(--wp-sys-status-warning-solid);
    background: var(--wp-sys-status-warning-container);
  }

  .term[data-changed] td {
    background: var(--wp-sys-status-warning-container);
  }

  .was {
    display: block;
  }

  /* "Hidden until the reveal" stays on one line like the values; the label
     column gives way. */
  .hidden-value {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  /* Rows cut in one by one: hidden until their turn, then there, no fade.
     Only the wait is animated (filled backwards); when it ends the row is its
     own visible self. A forwards fill of `visibility: visible` is not
     reliable in Chromium and left rows hidden. */
  .term[data-cut],
  .line[data-cut] {
    animation: cut var(--wp-motion-cut-wipe) linear calc(var(--wp-cut-delay) * 1ms) backwards;
  }

  @keyframes cut {
    from,
    to {
      visibility: hidden;
    }
  }

  :global([data-motion="reduced"]) .term[data-cut],
  :global([data-motion="reduced"]) .line[data-cut] {
    animation: none;
  }

  @media (prefers-reduced-motion: reduce) {
    :global([data-motion="system"]) .term[data-cut],
    :global([data-motion="system"]) .line[data-cut] {
      animation: none;
    }
  }
</style>
