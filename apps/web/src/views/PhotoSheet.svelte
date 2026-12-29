<!--
  What a photo answer is made of, above its actions (03 §2.9.4, §5.6): the
  rule the picture must follow, the picture that was chosen (re-encoded on
  the device, so it is what the seekers will get) and the tick for the rule.
  It sits in the scrolling part of the page; the buttons that take, choose and
  send are `PhotoCapture`, in the answer sheet.

  A picked picture opens in the redactor first, with the rule's tick, Send and
  Send as is. "Hide details" opens it again on a picture that waits here. A
  view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Checkbox,
    getMessagesContext,
    PhotoRedactor,
    Spinner,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PhotoPanelView } from "./answer.ts";
  import type { RedactorActions } from "./redact.ts";

  interface Props {
    photo: PhotoPanelView;
    /** The answer is on its way. */
    sending: boolean;
    onConfirm: (confirmed: boolean) => void;
    redact: RedactorActions;
    onEdit: () => void;
  }

  const { photo, sending, onConfirm, redact, onEdit }: Props = $props();

  const messages = getMessagesContext();
  const editor = $derived(photo.editor);
</script>

<section class="sheet" data-testid="photo-sheet" data-state={photo.draft.kind}>
  <div class="rule">
    <Text msg={ref("game.answer.photo.rule")} role="label" tone="secondary" as="p" />
    <Text msg={photo.requirement} role="callout" as="p" />
  </div>

  {#if photo.draft.kind === "preparing" && editor === undefined}
    <div class="wait">
      <Spinner size="sm" label={ref("game.answer.photo.preparing")} />
      <Text msg={ref("game.answer.photo.preparing")} role="callout" tone="secondary" />
    </div>
  {:else if photo.draft.kind === "ready"}
    <img
      class="preview"
      data-testid="photo-preview"
      src={photo.draft.previewUrl}
      alt={messages.resolve(ref("game.answer.photo.preview"))}
    />
    <div class="row">
      <Checkbox
        label={ref("game.answer.photo.confirm")}
        checked={photo.confirmed}
        disabled={sending}
        onChange={onConfirm}
      />
      <Button
        label={ref("game.answer.redact.edit")}
        icon="ui.eyeOff"
        variant="tertiary"
        disabled={sending}
        onPress={onEdit}
      />
    </div>
  {:else if photo.draft.kind === "failed"}
    <Banner tone="warning" title={photo.draft.reason} />
  {/if}
</section>

{#if editor !== undefined}
  <PhotoRedactor
    open
    src={editor.src}
    alt={ref("game.answer.redact.alt")}
    marks={editor.marks}
    tool={editor.tool}
    busy={editor.busy}
    reminder={editor.reminder
    ? {
      title: ref("game.answer.redact.reminderTitle"),
      body: ref("game.answer.redact.reminderBody"),
    }
    : undefined}
    confirm={{
      label: ref("game.answer.redact.confirm"),
      description: photo.requirement,
      checked: photo.confirmed,
      hint: ref("game.answer.redact.needConfirm"),
    }}
    sendLabel={ref("game.answer.photo.send")}
    skipLabel={ref("game.answer.redact.sendAsIs")}
    onTool={redact.onTool}
    onMark={redact.onMark}
    onUndo={redact.onUndo}
    onReset={redact.onReset}
    onSend={redact.onSend}
    onSkip={redact.onSkip}
    onCancel={redact.onCancel}
    onDismissReminder={redact.onDismissReminder}
    {onConfirm}
  />
{/if}

<style>
  .sheet {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .rule {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
  }

  .wait {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .preview {
    display: block;
    inline-size: 100%;
    max-block-size: 16rem;
    object-fit: contain;
    border-radius: var(--wp-shape-banner-radius);
    background: var(--wp-sys-surface-sunken);
  }
</style>
