<!--
  Between runs (03 §5.14, G25): who hides next, the planning countdown, what
  the app has done for the handover and the hiding order. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Countdown,
    Heading,
    HoldToConfirm,
    Icon,
    List,
    ListItem,
    Stack,
    Tag,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { NextRunView } from "./types.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    next: NextRunView;
    /** The start is on its way. */
    starting: boolean;
    onStart: () => void;
  }

  const { role, next, starting, onStart }: Props = $props();
</script>

<div class="page" data-testid="next-run" data-role={role}>
  <Stack gap="500" padding="400">
    <Stack gap="100">
      <Text
        msg={ref("game.nextRun.run", { index: next.index, count: next.count })}
        role="label"
        tone="secondary"
      />
      <Heading
        msg={ref(
          role === "hider" ? "game.nextRun.whoSelf" : "game.nextRun.who",
          { team: next.team },
        )}
        level={2}
      />
    </Stack>

    {#if next.timer !== undefined}
      <div class="timer" data-testid="planning-countdown">
        <Countdown
          kind="generic"
          label={ref("game.nextRun.timer")}
          deadline={next.timer.deadline}
          startedAt={next.timer.startedAt}
          remainingAtPause={next.timer.remainingAtPause}
          pausedAt={next.timer.pausedAt}
          size="xl"
          showLabel
          compact
          calm
        />
      </div>
    {/if}

    {#if role === "hider"}
      <div data-testid="start-now">
        <HoldToConfirm
          label={ref("game.nextRun.start")}
          disabled={starting}
          fullWidth
          onConfirm={onStart}
        />
      </div>
    {:else if role === "seeker"}
      <Text
        msg={ref("game.nextRun.seekerWait")}
        role="body"
        tone="secondary"
      />
    {/if}

    <Stack gap="200">
      <Heading msg={ref("game.nextRun.checks.title")} level={3} />
      <ul class="checks">
        <li>
          <Icon name="ui.check" size="sm" />
          <Text msg={ref("game.nextRun.checks.shuffled")} role="body" />
        </li>
        <li>
          <Icon name="ui.check" size="sm" />
          <Text msg={ref("game.nextRun.checks.private")} role="body" />
        </li>
      </ul>
    </Stack>

    <Stack gap="200">
      <Heading msg={ref("game.nextRun.order.title")} level={3} />
      <List label={ref("game.nextRun.order.title")}>
        {#each next.order as entry (entry.index)}
          <ListItem
            title={ref("game.nextRun.order.entry", {
              index: entry.index,
              team: entry.team,
            })}
          >
            {#snippet trailing()}
              {#if entry.total !== undefined}
                <Text
                  msg={ref("game.score.value", { value: entry.total })}
                  role="bodyStrong"
                  numeric
                />
              {:else if entry.current}
                <Tag label={ref("game.nextRun.order.next")} tone="accent" />
              {:else}
                <Text
                  msg={ref("game.nextRun.order.pending")}
                  role="callout"
                  tone="secondary"
                />
              {/if}
            {/snippet}
          </ListItem>
        {/each}
      </List>
    </Stack>
  </Stack>
</div>

<style>
  .page {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }

  .timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .checks {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .checks li {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    color: var(--wp-sys-text-primary);
  }
</style>
