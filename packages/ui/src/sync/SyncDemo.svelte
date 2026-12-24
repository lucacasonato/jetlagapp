<!--
  Story harness for the connection banner and the sync indicator: buttons that
  change the connection state, so a story can show "Back online" and the
  assertive announcement when something undelivered has a deadline.
-->
<script lang="ts">
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import ConnectionStatusBanner from "./ConnectionStatusBanner.svelte";
  import SyncStatusIndicator from "./SyncStatusIndicator.svelte";

  const start = storyClockStart();
  let phase = $state<"online" | "reconnecting" | "offline" | "maintenance" | "degraded">("online");
  let pending = $state(0);
  let urgent = $state(false);
</script>

<ClockStage {start} scrub={false}>
  <Stack gap="400">
    <ConnectionStatusBanner
      state={phase}
      pendingCount={pending}
      urgentPending={urgent}
      lastSyncedAt={start.subtract({ minutes: 3 })}
      retryAt={start.add({ minutes: 5 })}
      onOpenOutbox={() => {}}
    />
    <SyncStatusIndicator
      state={phase === "online" ? (pending > 0 ? "pending" : "synced") : phase === "reconnecting" ? "syncing" : "offline"}
      pendingCount={pending}
      lastSyncedAt={start.subtract({ minutes: 3 })}
      onPress={() => {}}
    />
    <Inline gap="200" wrap>
      <Button label={gameMessages.action.goOffline} variant="secondary" onPress={() => ((phase = "offline"), (pending = 3))} />
      <Button label={gameMessages.action.goOfflineUrgent} variant="secondary" onPress={() => ((phase = "offline"), (pending = 1), (urgent = true))} />
      <Button label={gameMessages.action.goOnline} variant="secondary" onPress={() => ((phase = "online"), (pending = 0), (urgent = false))} />
    </Inline>
  </Stack>
</ClockStage>
