<!--
  The location simulator's chip and keys on the Map tab (controller): gives the
  view the simulator's mode and sends back what the person asked for. It is
  loaded only in a local or staging build (`MapTab.svelte` imports it behind the
  build flag), so a production bundle has none of it.
-->
<script lang="ts">
  import { LocationSimulator } from "@jetlag/ui";
  import type { SimulatedLocation } from "./controllers/simulated-location.ts";

  interface Props {
    simulated: SimulatedLocation;
  }

  const { simulated }: Props = $props();

  let mode = $state<"off" | "armed" | "on">("off");
  $effect(() => {
    mode = simulated.mode;
    return simulated.onChange(() => {
      mode = simulated.mode;
    });
  });
</script>

<LocationSimulator
  {mode}
  onArm={() => simulated.arm()}
  onCancel={() => simulated.cancel()}
  onStop={() => simulated.stop()}
/>
