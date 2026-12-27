<!--
  What a photo answer is made of, above its actions (03 §2.9.4, §5.6): the
  rule the picture must follow, the picture that was chosen (re-encoded on
  the device, so it is what the seekers will get) and the tick for the rule.
  It sits in the scrolling part of the page; the buttons that take, choose and
  send are `PhotoCapture`, in the answer sheet. A view: props in, callbacks
  out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Checkbox,
    getMessagesContext,
    Spinner,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PhotoPanelView } from "./answer.ts";

  interface Props {
    photo: PhotoPanelView;
    /** The answer is on its way. */
    sending: boolean;
    onConfirm: (confirmed: boolean) => void;
  }

  const { photo, sending, onConfirm }: Props = $props();

  const messages = getMessagesContext();
</script>

<section class="sheet" data-testid="photo-sheet" data-state={photo.draft.kind}>
  <div class="rule">
    <Text msg={ref("game.answer.photo.rule")} role="label" tone="secondary" as="p" />
    <Text msg={photo.requirement} role="callout" as="p" />
  </div>

  {#if photo.draft.kind === "preparing"}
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
    <Checkbox
      label={ref("game.answer.photo.confirm")}
      checked={photo.confirmed}
      disabled={sending}
      onChange={onConfirm}
    />
  {:else if photo.draft.kind === "failed"}
    <Banner tone="warning" title={photo.draft.reason} />
  {/if}
</section>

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

  .preview {
    display: block;
    inline-size: 100%;
    max-block-size: 16rem;
    object-fit: contain;
    border-radius: var(--wp-shape-banner-radius);
    background: var(--wp-sys-surface-sunken);
  }
</style>
