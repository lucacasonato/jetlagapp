<!--
  A recoverable error (04 §5.3): what went wrong, a retry action and, if
  given, technical details behind a "Details" disclosure. The title is a
  heading and the icon is decoration, so the error never rests on colour.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Disclosure from "../containers/Disclosure.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    title: TextContent;
    body?: TextContent | undefined;
    onRetry?: (() => void) | undefined;
    /** Replaces the default "Try again". */
    retryLabel?: TextContent | undefined;
    /** Technical details, shown behind a disclosure. */
    details?: TextContent | undefined;
    busy?: boolean;
    level?: 2 | 3;
  }

  const { title, body, onRetry, retryLabel, details, busy = false, level = 2 }:
    Props = $props();

  const messages = getMessagesContext();
</script>

<div class="error">
  <span class="mark"><Icon name="ui.error" size="lg" /></span>
  <div class="text">
    <Text msg={title} role="title3" as={level === 2 ? "h2" : "h3"} />
    {#if body !== undefined}
      <Text msg={body} role="body" tone="secondary" as="p" />
    {/if}
  </div>
  {#if onRetry !== undefined}
    <Button
      label={retryLabel ?? messages.ui.retry}
      variant="primary"
      loading={busy}
      onPress={onRetry}
    />
  {/if}
  {#if details !== undefined}
    <div class="details">
      <Disclosure title={messages.ui.details} level={3}>
        <Text msg={details} role="code" tone="secondary" as="p" />
      </Disclosure>
    </div>
  {/if}
</div>

<style>
  .error {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    padding: var(--wp-space-800) var(--wp-space-400);
    text-align: center;
  }

  .mark {
    color: var(--wp-sys-status-danger-fg);
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    max-inline-size: 24rem;
  }

  /* As wide as its own content, centred under the retry button, and no
     wider than the text above. */
  .details {
    inline-size: fit-content;
    max-inline-size: min(100%, 24rem);
    text-align: start;
  }
</style>
