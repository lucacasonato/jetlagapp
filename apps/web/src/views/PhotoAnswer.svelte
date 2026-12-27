<!--
  A photo answer on the question's page (03 §5.6): the picture going up (the
  hider's own device), the answer that arrived before its image, and the
  picture itself, which opens full screen. The answer counts when the intent
  arrives, so "image arriving" is not a problem. A view: props in, callbacks
  out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    getMessagesContext,
    MediaViewer,
    Pressable,
    ProgressBar,
    Spinner,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PhotoAnswerView } from "./answer.ts";

  interface Props {
    photo: PhotoAnswerView;
  }

  const { photo }: Props = $props();

  const messages = getMessagesContext();
  let open = $state(false);
</script>

<section
  class="photo"
  data-testid="photo-answer"
  data-state={photo.kind}
  aria-label={messages.resolve(ref("game.answer.photo.title"))}
>
  {#if photo.kind === "ready"}
    <Pressable
      label={ref("game.answer.photo.open")}
      radius="md"
      onPress={() => (open = true)}
    >
      <img class="picture" src={photo.src} alt={messages.resolve(photo.alt)} />
    </Pressable>
    <MediaViewer
      bind:open
      items={[{ id: photo.id, kind: "image", src: photo.src, alt: photo.alt }]}
      onClose={() => (open = false)}
    />
  {:else if photo.kind === "uploading"}
    {#if photo.previewUrl !== undefined}
      <img class="picture dim" src={photo.previewUrl} alt="" />
    {/if}
    <ProgressBar
      value={photo.percent}
      label={ref("game.answer.photo.uploading")}
      valueText={ref("game.answer.photo.uploadingValue", { percent: photo.percent })}
    />
    <Text
      msg={ref("game.answer.photo.uploadingValue", { percent: photo.percent })}
      role="callout"
      tone="secondary"
      numeric
    />
  {:else if photo.kind === "retrying"}
    {#if photo.previewUrl !== undefined}
      <img class="picture dim" src={photo.previewUrl} alt="" />
    {/if}
    <Banner tone="warning" title={ref("game.answer.photo.retrying")} />
  {:else if photo.kind === "arriving"}
    {#if photo.previewSrc !== undefined}
      <img class="picture dim" src={photo.previewSrc} alt="" />
    {/if}
    <div class="wait">
      <Spinner size="sm" label={ref("game.answer.photo.arriving")} />
      <Text msg={ref("game.answer.photo.arriving")} role="callout" tone="secondary" />
    </div>
  {:else}
    <Text msg={ref("game.answer.photo.unavailable")} role="callout" tone="secondary" />
  {/if}
</section>

<style>
  .photo {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .picture {
    display: block;
    inline-size: 100%;
    max-block-size: 22rem;
    object-fit: contain;
    border-radius: var(--wp-shape-banner-radius);
    background: var(--wp-sys-surface-sunken);
  }

  .dim {
    opacity: 0.6;
  }

  .wait {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
  }
</style>
