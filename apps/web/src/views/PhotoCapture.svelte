<!--
  The buttons of a photo answer (03 §2.9.4, §5.6), in the camera slot of the
  answer sheet: take a photo with the camera, choose one from the library, and
  Send once the rule is ticked. The rule and the picture are `PhotoSheet`,
  above, in the scrolling part of the page. A view: props in, callbacks out
  (V2-17).
-->
<script lang="ts">
  import { Button, MediaPicker } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PhotoPanelView } from "./answer.ts";

  interface Props {
    photo: PhotoPanelView;
    /** The answer is on its way. */
    sending: boolean;
    onPick: (file: File) => void;
    onSend: () => void;
  }

  const { photo, sending, onPick, onSend }: Props = $props();

  const picked = (files: File[]) => {
    const file = files[0];
    if (file !== undefined) onPick(file);
  };
</script>

<div class="capture" data-testid="photo-capture" data-state={photo.draft.kind}>
  {#if photo.draft.kind === "ready"}
    <Button
      label={ref("game.answer.photo.send")}
      size="hero"
      fullWidth
      loading={sending}
      disabled={!photo.confirmed}
      onPress={onSend}
    />
    <MediaPicker
      label={ref("game.answer.photo.another")}
      icon="feed.image"
      variant="secondary"
      fullWidth
      disabled={sending}
      onPick={picked}
    />
  {:else}
    <MediaPicker
      label={ref("game.answer.photo.take")}
      icon="permission.camera"
      variant="primary"
      size="hero"
      fullWidth
      capture="environment"
      disabled={photo.draft.kind === "preparing"}
      onPick={picked}
    />
    <MediaPicker
      label={ref("game.answer.photo.choose")}
      icon="feed.image"
      variant="secondary"
      fullWidth
      disabled={photo.draft.kind === "preparing"}
      onPick={picked}
    />
  {/if}
</div>

<style>
  .capture {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
