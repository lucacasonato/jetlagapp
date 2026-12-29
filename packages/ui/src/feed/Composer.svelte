<!--
  The message composer (04 §5.6, 03 §6.2): a text field, attachments, a mic
  and send. It is a view: `value` and the attachments are the caller's, and it
  reports what the person did.

  - The mic shows while there is nothing to send and a `voice` source is
    given; typing or attaching turns it into the send button.
  - Attach opens a small menu for the camera, the library and a location.
  - `replyTo` shows what is being answered, with a way to drop it.
  - `softBlock` (the Zipped Lip) does not stop the person: pressing send asks
    first, with the reason and "Send anyway", and the override goes out with
    the message. The text is kept meanwhile.
  - `offline`: sending is still on. The line under the field says the message
    goes out when the connection is back, and it lands in the outbox.
  - `disabled` (a spectator, a read-only channel) keeps the field readable and
    gives the reason.
  Enter sends on a device with a fine pointer; Shift+Enter makes a new line.
  On a touch device Enter makes a new line and the send button sends.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { MenuEntry } from "../overlays/menu.ts";
  import AttachmentTray from "./AttachmentTray.svelte";
  import type { AttachmentItem, ComposerVoice, ReplyPreview, SoftBlock } from "./feed.ts";
  import VoiceRecorder from "./VoiceRecorder.svelte";

  interface Props {
    value?: string;
    attachments?: readonly AttachmentItem[];
    replyTo?: ReplyPreview | undefined;
    /** The field holds a message being rewritten, not a new one. */
    editing?: boolean;
    softBlock?: SoftBlock | undefined;
    disabled?: boolean;
    /** Why it is disabled. */
    disabledReason?: TextContent | undefined;
    offline?: boolean;
    sending?: boolean;
    /** Names the field: "Message to Everyone". */
    channel?: TextContent | undefined;
    maxLength?: number;
    voice?: ComposerVoice | undefined;
    /** Show the one-off hint for a hider writing to a channel seekers read. */
    voiceHint?: boolean;
    onSend: (options: { readonly override: boolean }) => void;
    onAttach?: ((files: File[]) => void) | undefined;
    /**
     * The caller takes the pictures itself (the device bridge strips their
     * metadata before they leave the device). They replace the file inputs of
     * `onAttach`: the camera and library entries call these.
     */
    onCapture?: (() => void) | undefined;
    onPick?: (() => void) | undefined;
    onAttachLocation?: (() => void) | undefined;
    onRemoveAttachment?: ((id: string) => void) | undefined;
    onRetryAttachment?: ((id: string) => void) | undefined;
    /** Opens the redactor on an attached picture marked `redactable`. */
    onRedactAttachment?: ((id: string) => void) | undefined;
    /** What the file inputs of `onAttach` offer. */
    attachKinds?: readonly ("image" | "video")[];
    onClearReply?: (() => void) | undefined;
    onCancelEdit?: (() => void) | undefined;
    onDismissVoiceHint?: (() => void) | undefined;
  }

  let {
    value = $bindable(""),
    attachments = [],
    replyTo,
    editing = false,
    softBlock,
    disabled = false,
    disabledReason,
    offline = false,
    sending = false,
    channel,
    maxLength = 4000,
    voice,
    voiceHint = false,
    onSend,
    onAttach,
    onCapture,
    onPick,
    onAttachLocation,
    onRemoveAttachment,
    onRetryAttachment,
    onRedactAttachment,
    attachKinds = ["image", "video"],
    onClearReply,
    onCancelEdit,
    onDismissVoiceHint,
  }: Props = $props();

  const messages = getMessagesContext();

  let attachButton = $state<HTMLButtonElement>();
  let field = $state<HTMLTextAreaElement>();

  // Starting a reply (a swipe, or Reply in a message's actions) puts the
  // cursor in the field, ready to write. What was being answered when the
  // composer appeared is left as it is.
  let answering: string | undefined;
  let seen = false;
  $effect(() => {
    const id = replyTo?.id;
    if (seen && id !== undefined && id !== answering) field?.focus();
    answering = id;
    seen = true;
  });
  let attachOpen = $state(false);
  let library = $state<HTMLInputElement>();
  let camera = $state<HTMLInputElement>();
  let asking = $state(false);
  let recording = $state(false);

  const accept = $derived(attachKinds.map((kind) => `${kind}/*`).join(","));
  const hasText = $derived(value.trim() !== "");

  const uploading = $derived(attachments.some((a) => a.upload !== undefined && a.upload.state !== "ready" && a.upload.state !== "failed"));
  const canSend = $derived(!disabled && !sending && (hasText || attachments.length > 0));
  const showMic = $derived(voice !== undefined && !hasText && attachments.length === 0);
  const count = $derived([...value].length);
  const nearLimit = $derived(count > maxLength * 0.9);
  const mode = $derived(
    disabled ? "disabled" : sending ? "sending" : recording ? "recording" : attachments.length > 0 ? "attaching" : hasText ? "typing" : "idle",
  );

  // A soft block is asked about again for every message.
  $effect(() => {
    if (softBlock === undefined) asking = false;
  });

  function send(): void {
    if (!canSend) return;
    if (softBlock !== undefined && !asking) {
      asking = true;
      return;
    }
    onSend({ override: softBlock !== undefined });
    asking = false;
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    if (matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    send();
  }

  const entries: readonly MenuEntry[] = $derived([
    ...(onAttach === undefined && onCapture === undefined && onPick === undefined
      ? []
      : [
        { id: "camera", label: { key: "feed.composer.camera" }, icon: "permission.camera" } as const,
        { id: "library", label: { key: "feed.composer.library" }, icon: "feed.image" } as const,
      ]),
    ...(onAttachLocation === undefined
      ? []
      : [{ id: "location", label: { key: "feed.composer.location" }, icon: "ui.locationPin" } as const]),
  ]);

  function choose(id: string): void {
    attachOpen = false;
    if (id === "camera") {
      if (onCapture !== undefined) onCapture();
      else camera?.click();
    } else if (id === "library") {
      if (onPick !== undefined) onPick();
      else library?.click();
    } else if (id === "location") onAttachLocation?.();
  }

  function picked(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length > 0) onAttach?.(files);
    input.value = "";
  }

  const label = $derived(
    channel === undefined
      ? { key: "feed.composer.label" }
      : { key: "feed.composer.labelChannel", params: { channel: messages.resolve(channel) } },
  );
</script>

<div class="composer" data-state={mode} data-offline={offline || undefined}>
  {#if replyTo !== undefined}
    <div class="reply">
      <Icon name="feed.reply" size="sm" />
      <span class="reply-text">
        <Text msg={{ key: "feed.composer.replyingTo", params: { author: messages.resolve(replyTo.author) } }} role="label" tone="secondary" maxLines={1} />
        <Text msg={replyTo.excerpt} role="footnote" tone="secondary" maxLines={1} />
      </span>
      {#if onClearReply !== undefined}
        <IconButton icon="ui.close" label={{ key: "feed.composer.cancelReply" }} onPress={onClearReply} />
      {/if}
    </div>
  {/if}

  {#if editing}
    <div class="reply">
      <Icon name="feed.edit" size="sm" />
      <span class="reply-text">
        <Text msg={{ key: "feed.composer.editing" }} role="label" tone="secondary" maxLines={1} />
      </span>
      {#if onCancelEdit !== undefined}
        <IconButton icon="ui.close" label={{ key: "feed.composer.cancelEdit" }} onPress={onCancelEdit} />
      {/if}
    </div>
  {/if}

  {#if voiceHint}
    <div class="notice" data-tone="info">
      <Icon name="ui.info" size="sm" />
      <Text msg={{ key: "feed.composer.hiderVoiceHint" }} role="footnote" tone="inherit" />
      {#if onDismissVoiceHint !== undefined}
        <Button label={{ key: "common.action.gotIt" }} variant="ghost" onPress={onDismissVoiceHint} />
      {/if}
    </div>
  {/if}

  {#if softBlock !== undefined}
    <div class="notice" data-tone="warning" data-asking={asking || undefined} role={asking ? "alert" : "status"}>
      <Icon name="ui.warning" size="sm" />
      <span class="notice-text">
        <Text msg={softBlock.reason} role="footnote" tone="inherit" />
        {#if asking}
          <Text msg={{ key: "feed.composer.softBlockAsk" }} role="footnote" tone="inherit" />
        {/if}
      </span>
      {#if asking}
        <Button label={{ key: "feed.composer.sendAnyway" }} variant="secondary" onPress={send} />
        <Button label={{ key: "common.action.cancel" }} variant="ghost" onPress={() => (asking = false)} />
      {/if}
    </div>
  {/if}

  <AttachmentTray items={attachments} onRemove={onRemoveAttachment} onRetry={onRetryAttachment} onRedact={onRedactAttachment} />

  {#if disabled && disabledReason !== undefined}
    <div class="notice" data-tone="neutral" role="status">
      <Icon name="ui.lock" size="sm" />
      <Text msg={disabledReason} role="footnote" tone="inherit" />
    </div>
  {/if}

  <div class="bar">
    {#if entries.length > 0}
      <IconButton
        bind:element={attachButton}
        icon="feed.attach"
        label={{ key: "feed.composer.attach" }}
        {disabled}
        onPress={() => (attachOpen = true)}
      />
    {/if}
    <div class="field" data-recording={recording || undefined}>
      <div class="grow" data-value={value}>
      <textarea
        bind:this={field}
        bind:value
        class="input"
        rows="1"
        dir="auto"
        enterkeyhint="send"
        aria-label={messages.resolve(label)}
        {disabled}
        maxlength={maxLength}
        onkeydown={keydown}
        placeholder={messages.resolve({ key: "feed.composer.placeholder" })}
      ></textarea>
      </div>
      {#if voice !== undefined && showMic}
        <VoiceRecorder
          source={voice.source}
          permission={voice.permission}
          maxDuration={voice.maxDuration}
          {disabled}
          bind:active={recording}
          onRecorded={voice.onRecorded}
          onNeedPermission={voice.onNeedPermission}
          onDiscard={voice.onDiscard}
          onHaptic={voice.onHaptic}
          onError={voice.onError}
        />
      {/if}
    </div>
    {#if !showMic}
      <IconButton
        icon="feed.send"
        variant="filled"
        label={{ key: "feed.composer.send" }}
        disabled={!canSend}
        loading={sending}
        onPress={send}
      />
    {/if}
  </div>

  <div class="status">
    {#if offline}
      <Icon name="sync.cloudOff" size="sm" />
      <Text msg={{ key: "feed.composer.offline" }} role="footnote" tone="secondary" />
    {:else if uploading}
      <Text msg={{ key: "feed.composer.uploading" }} role="footnote" tone="secondary" />
    {/if}
    {#if nearLimit}
      <span class="count"><Text msg={{ key: "feed.composer.count", params: { count, max: maxLength } }} role="footnote" tone="secondary" numeric /></span>
    {/if}
  </div>

  {#if onAttach !== undefined}
    <input bind:this={library} class="file" type="file" accept={accept} multiple tabindex="-1" aria-hidden="true" onchange={picked} />
    <input bind:this={camera} class="file" type="file" accept={accept} capture="environment" tabindex="-1" aria-hidden="true" onchange={picked} />
  {/if}
</div>

{#if entries.length > 0}
  <Menu
    bind:open={attachOpen}
    anchor={attachButton}
    label={{ key: "feed.composer.attachMenu" }}
    items={entries}
    placement="top-start"
    onSelect={choose}
  />
{/if}

<style>
  .composer {
    position: relative;
    display: grid;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-300);
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
  }

  .reply {
    display: flex;
    gap: var(--wp-space-200);
    align-items: center;
    padding-inline-start: var(--wp-space-200);
    border-inline-start: var(--wp-space-050) solid var(--wp-accent);
  }

  .reply-text {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .notice {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    align-items: center;
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .notice[data-tone="info"] {
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .notice[data-tone="warning"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .notice-text {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .bar {
    display: flex;
    gap: var(--wp-space-100);
    align-items: flex-end;
  }

  .field {
    position: relative;
    display: flex;
    flex: 1;
    gap: var(--wp-space-100);
    align-items: flex-end;
    min-inline-size: 0;
    padding-inline-start: var(--wp-space-400);
    border-radius: calc(var(--wp-size-target-min) / 2);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }

  .field:focus-within {
    box-shadow: inset 0 0 0 var(--wp-focus-width) var(--wp-sys-focus-ring);
  }

  /* While recording the recorder panel replaces the field: no outline for
     the swollen mic to cross. */
  .field[data-recording],
  .field[data-recording]:focus-within {
    background: transparent;
    box-shadow: none;
  }

  /* The field grows with its text: a hidden copy of the text sizes the box. */
  .grow {
    display: grid;
    flex: 1;
    min-inline-size: 0;
    max-block-size: calc(var(--wp-type-body-line) * 6 + var(--wp-space-300) * 2);
    overflow-y: auto;
  }

  .grow::after,
  .input {
    grid-area: 1 / 1;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-300) 0;
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .grow::after {
    content: attr(data-value) " ";
    visibility: hidden;
    pointer-events: none;
  }

  .input {
    min-inline-size: 0;
    overflow: hidden;
    border: 0;
    outline: 0;
    resize: none;
    background: transparent;
    color: inherit;
  }

  .input::placeholder {
    color: var(--wp-sys-text-tertiary);
  }

  .status {
    display: flex;
    gap: var(--wp-space-100);
    align-items: center;
    min-block-size: 0;
  }

  .status:empty {
    display: none;
  }

  .count {
    margin-inline-start: auto;
  }

  .file {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    opacity: 0;
    pointer-events: none;
  }
</style>
