<!--
  Story harness for the audit log: a played question that a correction took
  out, the dispute and the notice of a correction the viewer may not read.
-->
<script lang="ts">
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import AuditLog from "./AuditLog.svelte";
  import { storyEntries } from "./storydata.ts";

  interface Props {
    empty?: boolean;
    filter?: "all" | "corrections";
  }

  const { empty = false, filter = "all" }: Props = $props();
</script>

<ClockStage start={storyClockStart()} scrub={false}>
  <AuditLog entries={empty ? [] : storyEntries()} {filter} />
</ClockStage>
