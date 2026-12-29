<!--
  "Skip the hiding period" in the Testing section of the Game tab (test builds
  only): ends the rest of the hiding period once the hider team has confirmed
  its station. It is a hold (or a swipe on a phone), because it cannot be taken
  back. A view: props in, callbacks out (V2-17). `data-skip-hiding` is one of
  the marks `finish-build.ts` looks for in a production build.
-->
<script lang="ts">
  import { Banner, HoldToConfirm, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    /** Sent, or waiting for a connection. */
    pending: boolean;
    /** The server did not do it. */
    rejected: boolean;
    onSkip: () => void;
  }

  const { pending, rejected, onSkip }: Props = $props();
</script>

<div data-skip-hiding data-testid="skip-hiding">
  <Stack gap="200">
    <Text msg={ref("game.gamePanel.skipHidingHint")} role="callout" tone="secondary" />
    {#if rejected}
      <Banner tone="danger" title={ref("game.gamePanel.skipHidingRejected")} />
    {/if}
    {#if pending}
      <Text msg={ref("game.gamePanel.skipHidingSending")} role="callout" tone="secondary" />
    {/if}
    <HoldToConfirm
      label={ref("game.gamePanel.skipHiding")}
      variant="secondary"
      disabled={pending}
      fullWidth
      onConfirm={onSkip}
    />
  </Stack>
</div>
