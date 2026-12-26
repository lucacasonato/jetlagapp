<!--
  What the game shell shows before there is a game to show: opening it, or why
  it did not open. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Button, ErrorState, Spinner, Stack } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    state: "loading" | "failed" | "notMember";
    onRetry?: (() => void) | undefined;
    onExit?: (() => void) | undefined;
  }

  const { state, onRetry, onExit }: Props = $props();
</script>

<div class="frame" data-testid="game-state" data-state={state}>
  {#if state === "loading"}
    <Spinner size="lg" label={ref("game.load.title")} />
  {:else if state === "failed"}
    <Stack align="center" gap="200">
      <ErrorState
        title={ref("game.load.failedTitle")}
        body={ref("game.load.failedBody")}
        {onRetry}
      />
    </Stack>
  {:else}
    <Stack align="center" gap="200">
      <ErrorState
        title={ref("game.load.notMemberTitle")}
        body={ref("game.load.notMemberBody")}
      />
      {#if onExit !== undefined}
        <Button
          variant="secondary"
          label={ref("common.action.goToGames")}
          onPress={onExit}
        />
      {/if}
    </Stack>
  {/if}
</div>

<style>
  .frame {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    min-block-size: 100%;
    padding: var(--wp-space-400);
  }
</style>
