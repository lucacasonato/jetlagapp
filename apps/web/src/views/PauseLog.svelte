<!--
  The log of the game's pauses (03 §8.6): who paused, when, how long and why.
  It is for looking back, so it is quiet: one closed row at the end of the
  Game tab that opens to the list. Nothing shows until there has been one. A
  view: props in (V2-17).
-->
<script lang="ts">
  import { Disclosure, PAUSE_REASON_KEYS, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PauseLogProps } from "./types.ts";

  interface Props {
    log: readonly PauseLogProps[];
  }

  const { log }: Props = $props();
</script>

{#if log.length > 0}
  <section class="card" data-testid="pause-history">
    <Disclosure
      title={ref("game.pause.log.count", { count: log.length })}
      level={2}
    >
      <ul class="log" data-testid="pause-log">
        {#each log as entry (entry.id)}
          <li class="entry">
            <span class="line">
              <Text msg={entry.name} role="callout" tone="primary" maxLines={1} />
              <Text
                msg={{ key: PAUSE_REASON_KEYS[entry.reason] }}
                role="caption"
                tone="secondary"
              />
            </span>
            <Text
              msg={entry.length === undefined
              ? ref("game.pause.log.open", { at: entry.at })
              : ref("game.pause.log.closed", {
                at: entry.at,
                length: entry.length,
              })}
              role="caption"
              tone="secondary"
            />
          </li>
        {/each}
      </ul>
    </Disclosure>
  </section>
{/if}

<style>
  /* A filled card like the rows above it, so its edges line up with them. */
  .card {
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .log {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    flex-direction: column;
  }

  .line {
    display: flex;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }
</style>
