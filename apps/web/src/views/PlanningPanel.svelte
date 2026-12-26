<!--
  The run before the hiding period (03 §5.1): the hider team starts it when
  ready, everyone else waits. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Button, Heading, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    /** The hiding team's name. */
    team: string;
    /** The start is on its way. */
    starting: boolean;
    onStart: () => void;
  }

  const { role, team, starting, onStart }: Props = $props();
</script>

<div data-testid="planning-panel">
<Stack gap="300" role="group">
  {#if role === "hider"}
    <Heading msg={ref("game.planning.hider.title")} level={2} />
    <Text msg={ref("game.planning.hider.body")} role="body" />
    <div data-testid="start-hiding">
      <Button
        label={ref("game.planning.hider.start")}
        loading={starting}
        fullWidth
        onPress={onStart}
      />
    </div>
  {:else if role === "seeker"}
    <Heading msg={ref("game.planning.seeker.title", { team })} level={2} />
    <Text msg={ref("game.planning.seeker.body")} role="body" />
  {:else}
    <Heading msg={ref("game.planning.spectator.title")} level={2} />
    <Text msg={ref("game.planning.spectator.body", { team })} role="body" />
  {/if}
</Stack>
</div>
