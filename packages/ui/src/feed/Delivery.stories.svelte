<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { feedMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import OutboxDemo from "./OutboxDemo.svelte";

  const { Story } = defineMeta({
    title: "Feed/DeliveryStatus and OutboxSheet",
    component: DeliveryStatus,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- The ladder in its three forms: inline under a bubble, a badge on a chip, a block in a card. Move the clock to see the deadline pass. -->
<Story name="Ladder">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    <ClockStage {start}>
      <Stack gap="400">
        <Stack gap="200">
          <DeliveryStatus state="sending" queuedAt={start.subtract({ seconds: 5 })} />
          <DeliveryStatus state="queued" queuedAt={start.subtract({ minutes: 3 })} onRetry={none} />
          <DeliveryStatus state="queued" queuedAt={start.subtract({ minutes: 3 })} nextRetryAt={start.add({ seconds: 10 })} attempts={2} onRetry={none} />
          <DeliveryStatus state="queued" queuedAt={start.subtract({ minutes: 1 })} deadline={start.add({ minutes: 4 })} onRetry={none} />
          <DeliveryStatus state="queued" queuedAt={start.subtract({ minutes: 9 })} deadline={start.subtract({ minutes: 1 })} onRetry={none} />
          <DeliveryStatus state="failed" problem={feedMessages.reason.stale} onRetry={none} onDetails={none} />
          <DeliveryStatus state="delivered" deliveredAt={start.subtract({ seconds: 1 })} />
        </Stack>
        <Inline gap="200" wrap>
          <DeliveryStatus variant="badge" state="sending" queuedAt={start.subtract({ seconds: 5 })} />
          <DeliveryStatus variant="badge" state="queued" queuedAt={start.subtract({ minutes: 3 })} />
          <DeliveryStatus variant="badge" state="queued" queuedAt={start.subtract({ minutes: 1 })} deadline={start.add({ minutes: 4 })} />
          <DeliveryStatus variant="badge" state="queued" queuedAt={start.subtract({ minutes: 9 })} deadline={start.subtract({ minutes: 1 })} />
          <DeliveryStatus variant="badge" state="failed" problem={feedMessages.reason.stale} />
          <DeliveryStatus variant="badge" state="delivered" deliveredAt={start.subtract({ seconds: 1 })} />
        </Inline>
        <Stack gap="200">
          <DeliveryStatus variant="block" state="queued" queuedAt={start.subtract({ minutes: 1 })} deadline={start.add({ minutes: 4 })} onRetry={none} />
          <DeliveryStatus variant="block" state="queued" queuedAt={start.subtract({ minutes: 9 })} deadline={start.subtract({ minutes: 1 })} onRetry={none} />
          <DeliveryStatus variant="block" state="failed" problem={feedMessages.reason.stale} onRetry={none} onDetails={none} />
        </Stack>
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- A deadline item pinned on top, the rest oldest first, one that failed. Retry, retry all, discard (two steps). -->
<Story name="Outbox">
  {#snippet template()}
    <OutboxDemo />
  {/snippet}
</Story>

<Story name="OutboxClosed">
  {#snippet template()}
    <OutboxDemo initiallyOpen={false} />
  {/snippet}
</Story>

<Story name="OutboxEmpty">
  {#snippet template()}
    <OutboxDemo empty />
  {/snippet}
</Story>
