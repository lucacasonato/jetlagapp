<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import ConnectionStatusBanner from "./ConnectionStatusBanner.svelte";
  import SyncDemo from "./SyncDemo.svelte";
  import SyncStatusIndicator from "./SyncStatusIndicator.svelte";

  const { Story } = defineMeta({
    title: "Sync/ConnectionStatusBanner and SyncStatusIndicator",
    component: ConnectionStatusBanner,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- Go offline, with or without an answer that has a deadline, then come back: "Back online" shows for two seconds. -->
<Story name="Interactive">
  {#snippet template()}
    <SyncDemo />
  {/snippet}
</Story>

<!-- Every connection state of the banner. The visual baseline. -->
<Story name="BannerStates">
  {#snippet template()}
    {@const start = storyClockStart()}
    {@const synced = start.subtract({ minutes: 3 })}
    <ClockStage {start} scrub={false}>
      <Stack gap="300">
        <ConnectionStatusBanner state="reconnecting" now={start} />
        <ConnectionStatusBanner state="offline" lastSyncedAt={synced} now={start} />
        <ConnectionStatusBanner state="offline" pendingCount={3} lastSyncedAt={synced} onOpenOutbox={none} now={start} />
        <ConnectionStatusBanner state="offline" pendingCount={1} urgentPending lastSyncedAt={synced} onOpenOutbox={none} now={start} />
        <ConnectionStatusBanner state="maintenance" retryAt={start.add({ minutes: 5 })} now={start} />
        <ConnectionStatusBanner state="degraded" now={start} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The always-visible indicator: every state, quiet or pressable. The visual baseline. -->
<Story name="IndicatorStates">
  {#snippet template()}
    {@const start = storyClockStart()}
    <ClockStage {start} scrub={false}>
      <Inline gap="300" wrap>
        <SyncStatusIndicator state="synced" now={start} />
        <SyncStatusIndicator state="syncing" now={start} />
        <SyncStatusIndicator state="pending" pendingCount={3} now={start} onPress={none} />
        <SyncStatusIndicator state="offline" lastSyncedAt={start.subtract({ minutes: 3 })} now={start} onPress={none} />
        <SyncStatusIndicator state="offline" now={start} />
        <SyncStatusIndicator state="error" now={start} onPress={none} />
      </Inline>
    </ClockStage>
  {/snippet}
</Story>
