<!--
  What an error boundary shows (03 §1.4, 04 §5.3): a title and a body from the
  catalog, a retry, and an optional way out. A view: props in, callbacks out.
-->
<script lang="ts">
  import { Button, ErrorState, Stack, type TextContent } from "@jetlag/ui";

  interface Props {
    title: TextContent;
    body: TextContent;
    /** Runs the failed part again. Absent: no retry. */
    onRetry?: (() => void) | undefined;
    retryLabel?: TextContent | undefined;
    /** A second way out, such as "Go to Games". */
    exitLabel?: TextContent | undefined;
    onExit?: (() => void) | undefined;
  }

  const { title, body, onRetry, retryLabel, exitLabel, onExit }: Props =
    $props();
</script>

<div class="frame" data-testid="error-frame">
  <Stack align="center" gap="200">
    <ErrorState {title} {body} {onRetry} {retryLabel} />
    {#if exitLabel !== undefined && onExit !== undefined}
      <Button variant="secondary" label={exitLabel} onPress={onExit} />
    {/if}
  </Stack>
</div>

<style>
  .frame {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-block-size: 100%;
  }
</style>
