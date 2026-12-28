<!--
  Copy or share the invite link (04 §5.4). The copy and the share sheet are
  the host's (the web clipboard and Web Share, or the native share sheet), so
  the component reports presses and does not touch either. After `onCopy` the
  button reads "Link copied" for two seconds and the change is announced.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";

  interface Props {
    url: string;
    /** Called when copy is pressed. A rejected promise shows no confirmation. */
    onCopy: () => void | Promise<void>;
    /** Without it there is no share button (a browser with no share sheet). */
    onShare?: (() => void) | undefined;
    /** Shows the confirmation for this long. Default two seconds. */
    confirmFor?: Temporal.Duration;
    showUrl?: boolean;
  }

  const {
    url,
    onCopy,
    onShare,
    confirmFor = Temporal.Duration.from({ seconds: 2 }),
    showUrl = true,
  }: Props = $props();

  const announcer = getAnnouncer();
  const messages = getMessagesContext();
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy(): Promise<void> {
    try {
      await onCopy();
    } catch {
      return;
    }
    copied = true;
    announcer.announce({ key: "lobby.share.copied" });
    clearTimeout(timer);
    timer = setTimeout(() => (copied = false), confirmFor.total({ unit: "milliseconds" }));
  }

  $effect(() => () => clearTimeout(timer));
</script>

<Stack gap="200">
  {#if showUrl}
    <span class="url"><Text msg={userText(url)} role="callout" selectable /></span>
  {/if}
  <span class="buttons" role="group" aria-label={messages.resolve({ key: "lobby.share.label" })}>
    <Button
      label={{ key: copied ? "lobby.share.copied" : "lobby.share.copy" }}
      icon={copied ? "ui.check" : "game.copy"}
      variant="secondary"
      onPress={copy}
    />
    {#if onShare !== undefined}
      <Button label={{ key: "lobby.share.share" }} icon="game.share" variant="primary" onPress={onShare} />
    {/if}
  </span>
</Stack>

<style>
  .url {
    overflow-wrap: anywhere;
  }

  .buttons {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
