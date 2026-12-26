<!--
  The end of the game (03 §5.15, G26): the winner on a full screen, with a
  trophy, their best run counting up and the runner-up with the margin. A tie
  is a shared win; the winner's own side is told "You win!". A view: props in,
  callbacks out (V2-17). There is no confetti component yet; the count-up
  holds still with reduced motion.
-->
<script lang="ts">
  import {
    CountUp,
    FullScreenTakeover,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { GameOverView } from "./types.ts";

  interface Props {
    open: boolean;
    over: GameOverView | undefined;
    onScoreboard: () => void;
    onExit: () => void;
    onDismiss: () => void;
  }

  const { open, over, onScoreboard, onExit, onDismiss }: Props = $props();

  const names = $derived(
    over === undefined
      ? ""
      : new Intl.ListFormat(undefined, { type: "conjunction" }).format(
        over.winners,
      ),
  );
  const title = $derived(
    over === undefined
      ? ref("game.over.titleNone")
      : over.mine
      ? ref("game.over.titleMine")
      : over.winners.length === 1
      ? ref("game.over.titleOne", { team: names })
      : ref("game.over.titleShared"),
  );
  const body = $derived(
    over !== undefined && (over.winners.length > 1 || over.mine)
      ? over.winners.length > 1
        ? ref("game.over.bodyShared", { teams: names })
        : ref("game.over.titleOne", { team: names })
      : undefined,
  );
</script>

<FullScreenTakeover
  {open}
  kind="gameOver"
  {title}
  {body}
  dismissible
  actions={[
    { label: ref("game.over.scoreboard"), onPress: onScoreboard },
    { label: ref("game.over.exit"), variant: "secondary", onPress: onExit },
  ]}
  {onDismiss}
>
  {#if over !== undefined}
    <div data-testid="game-over-best">
      <Stack gap="400" align="center">
        <Stack gap="100" align="center">
          <Text msg={ref("game.over.best")} role="label" tone="secondary" />
          <CountUp value={over.best} role="timerXl" />
        </Stack>
        {#if over.runnerUp !== undefined}
          <Text
            msg={ref("game.over.runnerUp", {
              team: over.runnerUp.team,
              time: over.runnerUp.best,
              behind: over.runnerUp.behind,
            })}
            role="callout"
            tone="secondary"
          />
        {/if}
      </Stack>
    </div>
  {/if}
</FullScreenTakeover>
