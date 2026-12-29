<!--
  The location simulator's entry in the Game tab (test builds only): for a
  phone with no keyboard shortcut. "Simulate location" arms the click and goes
  to the map; "Stop simulating" goes back to the real position. A view: props
  in, callbacks out (V2-17). `extra` is the rest of the Testing section: other
  test tools add their own entries under the simulator's.
-->
<script lang="ts">
  import { Heading, Icon, List, ListItem, Stack } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import { ref } from "../lib/screens.ts";
  import type { SimulationView } from "./game-map.ts";

  interface Props {
    simulation: SimulationView;
    extra?: Snippet | undefined;
  }

  const { simulation, extra }: Props = $props();
</script>

<Stack gap="200">
  <Heading msg={ref("game.gamePanel.simulateHeading")} level={2} />
  <div data-testid="map-simulation" data-mode={simulation.mode}>
    <List label={ref("game.gamePanel.simulateHeading")}>
      <ListItem
        title={ref("game.gamePanel.simulate")}
        subtitle={ref("game.gamePanel.simulateHint")}
        onPress={simulation.onArm}
      >
        {#snippet leading()}
          <Icon name="map.locate" size="md" />
        {/snippet}
      </ListItem>
      {#if simulation.mode !== "off"}
        <ListItem
          title={ref("game.gamePanel.simulateStop")}
          subtitle={ref("game.gamePanel.simulateStopHint")}
          onPress={simulation.onStop}
        >
          {#snippet leading()}
            <Icon name="ui.close" size="md" />
          {/snippet}
        </ListItem>
      {/if}
    </List>
  </div>
  {#if extra !== undefined}{@render extra()}{/if}
</Stack>
