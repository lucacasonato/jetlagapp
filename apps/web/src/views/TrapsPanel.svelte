<!--
  The Time Traps of the run, on the Game tab (03 §5.8): every placed trap with
  what it is worth now, and the way for either side to say that the seekers
  passed through. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Heading,
    Stack,
    TimeTrapList,
    type TimeTrapView,
    type TrapStatus,
    type ViewerRole,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    traps: readonly TimeTrapView[];
    viewer: ViewerRole;
    status: TrapStatus;
    onTrigger: (trapId: string) => void;
  }

  const { traps, viewer, status, onTrigger }: Props = $props();
</script>

<div data-testid="traps-panel">
  <Stack gap="200">
    <Heading msg={ref("game.trap.title")} level={2} />
    <TimeTrapList {traps} {viewer} {status} {onTrigger} />
  </Stack>
</div>
