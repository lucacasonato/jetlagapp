<!--
  The Soothsayer's prediction (03 §5.9): the question the hider expects the
  seekers to ask next, chosen from the catalog and locked. It is secret and it
  is optional each time. The lock is a hold, because a prediction cannot be
  taken back once the next question is asked. A view: props in, callbacks out
  (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    HoldToConfirm,
    Icon,
    PickList,
    type PickOption,
    Sheet,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    open: boolean;
    options: readonly PickOption[];
    /** The question already predicted, if there is one. */
    current: string | undefined;
    sending: boolean;
    failure: TextContent | undefined;
    onLock: (catalogId: string) => void;
    onCancel: () => void;
  }

  const { open, options, current, sending, failure, onLock, onCancel }: Props =
    $props();

  let chosen = $state<string | undefined>(undefined);
  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen) chosen = current;
    wasOpen = open;
  });
</script>

<Sheet {open} title={ref("game.predict.title")} size="large" onDismiss={onCancel}>
  <div data-testid="predict-sheet">
    <Stack gap="300">
      <p class="secret">
        <Icon name="ui.lock" size="sm" />
        <Text msg={ref("game.predict.secret")} role="callout" tone="secondary" as="span" />
      </p>
      <PickList
        label={ref("game.predict.title")}
        {options}
        value={chosen}
        onChange={(id) => (chosen = id)}
      />
      {#if failure !== undefined}
        <Banner tone="danger" title={ref("game.predict.refused")} body={failure} />
      {/if}
      <div data-testid="lock-prediction">
      <HoldToConfirm
        label={ref("game.predict.lock")}
        size="lg"
        fullWidth
        disabled={chosen === undefined || sending}
        disabledReason={chosen === undefined ? ref("game.predict.choose") : undefined}
        onConfirm={() => chosen !== undefined && onLock(chosen)}
      />
      </div>
    </Stack>
  </div>
</Sheet>

<style>
  .secret {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    margin: 0;
  }
</style>
