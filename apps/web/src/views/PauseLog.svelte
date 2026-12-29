<!--
  The log of the game's pauses (03 §8.6): who paused, when, how long and why.
  Nothing shows until there has been one. A view: props in (V2-17).
-->
<script lang="ts">
  import { List, ListItem, PAUSE_REASON_KEYS, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import GameSection from "./GameSection.svelte";
  import type { PauseLogProps } from "./types.ts";

  interface Props {
    log: readonly PauseLogProps[];
  }

  const { log }: Props = $props();
</script>

{#if log.length > 0}
  <GameSection title={ref("game.pause.log.title")}>
    <div data-testid="pause-log">
      <List label={ref("game.pause.log.title")}>
        {#each log as entry (entry.id)}
          <ListItem
            title={entry.name}
            subtitle={entry.length === undefined
            ? ref("game.pause.log.open", { at: entry.at })
            : ref("game.pause.log.closed", {
              at: entry.at,
              length: entry.length,
            })}
          >
            {#snippet trailing()}
              <Text
                msg={{ key: PAUSE_REASON_KEYS[entry.reason] }}
                role="callout"
                tone="secondary"
              />
            {/snippet}
          </ListItem>
        {/each}
      </List>
    </div>
  </GameSection>
{/if}
