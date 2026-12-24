<!--
  The run order (04 §5.4): which team hides in which run, and where the game is
  in it. Used for the lobby reveal, the "Next run" tab and the game tab. Each
  run is `done` (with its hiding time when it has one), `current`, `next` or
  `upcoming`. The status is always a word and an icon, never the colour alone.

  An ordered list; each run is read as one sentence: "Run 3 of 6, Leo, next".
  `compact` drops the team mark and tightens the rows for strips. It is a
  view: the caller says which run is current.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import TeamMark from "../game/TeamMark.svelte";
  import type { HidingRunView, RunStatus } from "./room.ts";

  interface Props {
    runs: readonly HidingRunView[];
    compact?: boolean;
  }

  const { runs, compact = false }: Props = $props();

  const STATUS_KEYS: Readonly<Record<RunStatus, string>> = {
    done: "lobby.hidingOrder.status.done",
    current: "lobby.hidingOrder.status.current",
    next: "lobby.hidingOrder.status.next",
    upcoming: "lobby.hidingOrder.status.upcoming",
  };

  const STATUS_ICONS = {
    done: "ui.check",
    current: "time.clock",
    next: "ui.chevronRight",
    upcoming: "time.hourglass",
  } as const;

  const messages = getMessagesContext();

  function label(run: HidingRunView, index: number) {
    const params = {
      position: index + 1,
      count: runs.length,
      team: messages.resolve(run.team.name),
      status: messages.resolve({ key: STATUS_KEYS[run.status] }),
    };
    return run.score === undefined
      ? { key: "lobby.hidingOrder.itemLabel", params }
      : { key: "lobby.hidingOrder.itemLabelScore", params: { ...params, score: run.score } };
  }
</script>

{#if runs.length === 0}
  <Text msg={{ key: "lobby.hidingOrder.empty" }} role="callout" tone="secondary" as="p" />
{:else}
  <ol class="runs" data-compact={compact || undefined} aria-label={messages.resolve({ key: "lobby.hidingOrder.label" })}>
    {#each runs as run, index (index)}
      <li class="run" data-status={run.status}>
        <span class="row" role="group" aria-label={messages.resolve(label(run, index))}>
          <span class="position" aria-hidden="true">
            <Text msg={{ key: "lobby.hidingOrder.run", params: { position: index + 1 } }} role="label" tone="inherit" numeric />
          </span>
          {#if !compact}
            <span class="mark" aria-hidden="true"><TeamMark slot={run.team.slot} /></span>
          {/if}
          <span class="name" aria-hidden="true">
            <Text msg={run.team.name} role={run.status === "current" ? "bodyStrong" : "body"} tone="inherit" maxLines={1} />
          </span>
          {#if run.score !== undefined}
            <span class="score" aria-hidden="true">
              <Text msg={{ key: "lobby.hidingOrder.score", params: { score: run.score } }} role="label" tone="secondary" numeric />
            </span>
          {/if}
          <span class="status" aria-hidden="true">
            <Icon name={STATUS_ICONS[run.status]} size="sm" />
            <Text msg={{ key: STATUS_KEYS[run.status] }} role="label" tone="inherit" />
          </span>
        </span>
      </li>
    {/each}
  </ol>
{/if}

<style>
  .runs {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .runs[data-compact] {
    gap: var(--wp-space-100);
  }

  .runs[data-compact] .row {
    min-block-size: 0;
    padding: var(--wp-space-100) var(--wp-space-200);
    gap: var(--wp-space-200);
  }

  .position {
    flex: none;
    min-inline-size: var(--wp-size-icon-lg);
    color: var(--wp-sys-text-secondary);
  }

  .mark {
    flex: none;
    display: inline-flex;
    color: var(--wp-accent);
  }

  .name {
    flex: 1;
    min-inline-size: 0;
  }

  .score {
    flex: none;
  }

  .status {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  /* The run being played has the accent frame and a heavier border. */
  .run[data-status="current"] .row {
    border-color: var(--wp-accent);
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    box-shadow: 0 0 0 var(--wp-border-frame-chip) var(--wp-accent);
  }

  .run[data-status="current"] .status,
  .run[data-status="current"] .position {
    color: inherit;
  }

  .run[data-status="next"] .row {
    border-style: dashed;
    border-color: var(--wp-sys-border-strong);
  }

  .run[data-status="done"] .row,
  .run[data-status="upcoming"] .row {
    background: var(--wp-sys-surface-sunken);
  }
</style>
