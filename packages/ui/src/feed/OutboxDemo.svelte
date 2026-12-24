<!--
  Story harness for OutboxSheet: a few waiting items, one with a deadline
  that is running and one that failed. "Retry" and "Discard" change the list
  the way the outbox would, and the scrubber moves the clock past the
  deadline.
-->
<script lang="ts">
  import { feedMessages, feedReadout } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import OutboxSheet from "./OutboxSheet.svelte";
  import type { PendingIntent } from "./outbox.ts";

  interface Props {
    empty?: boolean;
    initiallyOpen?: boolean;
  }

  const { empty = false, initiallyOpen = true }: Props = $props();

  const start = storyClockStart().add({ hours: 1 });
  const ago = (minutes: number) => start.subtract({ minutes });

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  // svelte-ignore state_referenced_locally
  let items = $state<PendingIntent[]>(empty ? [] : [
    { id: "chat-1", kind: "chat", summary: feedMessages.summary.message, queuedAt: ago(9), attempts: 3, state: "queued", discardable: true },
    { id: "react-1", kind: "reaction", summary: feedMessages.summary.reaction, queuedAt: ago(8), attempts: 1, state: "queued", discardable: true },
    { id: "answer-1", kind: "answer", summary: feedMessages.summary.answer, queuedAt: ago(2), deadline: start.add({ minutes: 4 }), attempts: 2, nextRetryAt: start.add({ seconds: 10 }), state: "queued", discardable: false },
    { id: "evidence-1", kind: "evidence", summary: feedMessages.summary.evidence, queuedAt: ago(5), attempts: 4, state: "failed", problem: feedMessages.reason.stale, discardable: true },
  ]);
  let retried = $state(0);

  function retry(id: string): void {
    retried += 1;
    items = items.map((item) => (item.id === id ? { ...item, state: "sending" as const } : item));
  }
</script>

<ClockStage {start}>
  <Stack gap="300">
    <Button label={feedMessages.action.openOutbox} variant="secondary" onPress={() => (open = true)} />
    <Text msg={feedReadout.retried(retried)} role="footnote" tone="secondary" />
    <OutboxSheet
      bind:open
      {items}
      onRetry={retry}
      onRetryAll={() => {
        retried += 1;
        items = items.map((item) => (item.state === "queued" ? { ...item, state: "sending" as const } : item));
      }}
      onDiscard={(id) => (items = items.filter((item) => item.id !== id))}
    />
  </Stack>
</ClockStage>
