<!--
  An image or video message (04 §5.6, 03 §6.2): up to ten files and a
  caption. The feed shows a grid of up to four, with "+N" on the last when
  there are more; opening one hands the index to `onOpen`, and the screen
  shows the files in `MediaViewer`. A picture arrives in two steps: the small
  preview at once, blurred, then the size that is sharp at this screen, which
  fades in over it (`ProgressivePicture`). The files are the worker's,
  stripped of metadata (D6), or the local file while it is the viewer's own
  upload.

  Each file shows its own upload as a small badge in the corner, so that it
  does not cover the picture: waiting (a clock), uploading (a ring), paused,
  processing. A failure, which has a retry, is the one state drawn over the
  middle. A file that is not ready cannot be opened.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import ProgressivePicture from "./ProgressivePicture.svelte";
  import Text from "../foundations/Text.svelte";
  import type { MediaThumb, RichBlock } from "./feed.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import MessageBubble from "./MessageBubble.svelte";
  import RichText from "./RichText.svelte";
  import UploadProgress from "./UploadProgress.svelte";
  import { isActive } from "./upload.ts";

  interface Props extends MessageFrameProps {
    media: readonly MediaThumb[];
    caption?: readonly RichBlock[] | undefined;
    onOpen?: ((index: number) => void) | undefined;
    onRetryUpload?: ((index: number) => void) | undefined;
  }

  const { media, caption, onOpen, onRetryUpload, ...frame }: Props = $props();

  const messages = getMessagesContext();

  /** The grid shows at most four. */
  const SHOWN = 4;
  const shown = $derived(media.slice(0, SHOWN));
  const more = $derived(media.length - SHOWN);

  const ready = (thumb: MediaThumb) =>
    thumb.upload === undefined || thumb.upload.state === "ready";
  const single = $derived(media.length === 1 ? media[0] : undefined);
  const ratio = $derived(
    single?.width !== undefined && single.height !== undefined && single.height > 0
      ? Math.min(2, Math.max(0.6, single.width / single.height))
      : 4 / 3,
  );
</script>

<MessageBubble {...frame} flush overlayMeta={caption === undefined || caption.length === 0}>
  <div class="media">
    <ul class="grid" data-count={shown.length} style:--ratio={ratio}>
      {#each shown as thumb, i (thumb.id)}
        <li class="cell" data-media-thumb={thumb.id}>
          {#snippet face()}
            {#if thumb.src !== undefined || thumb.placeholder !== undefined}
              <span class="picture">
                <ProgressivePicture
                  src={thumb.src}
                  placeholder={thumb.placeholder}
                  alt={messages.resolve(thumb.alt)}
                  preview={thumb.preview === true}
                />
              </span>
            {:else}
              <span class="picture empty" role="img" aria-label={messages.resolve(thumb.alt)}></span>
            {/if}
            {#if thumb.kind === "video" && ready(thumb)}
              <span class="badge" aria-hidden="true">
                <Icon name="feed.play" size="sm" />
                {#if thumb.duration !== undefined}
                  <Text msg={{ key: "feed.media.duration", params: { duration: thumb.duration } }} role="caption" tone="inherit" numeric />
                {/if}
              </span>
            {/if}
            {#if i === SHOWN - 1 && more > 0}
              <span class="more" aria-hidden="true"><Text msg={{ key: "feed.media.more", params: { count: more } }} role="title3" tone="inherit" numeric /></span>
            {/if}
          {/snippet}
          {#if onOpen !== undefined && ready(thumb)}
            <Pressable
              onPress={() => onOpen(i)}
              hitSlop="none"
              radius="none"
            >
              <span class="face">{@render face()}</span>
            </Pressable>
          {:else}
            <span class="face">{@render face()}</span>
          {/if}
          {#if thumb.upload !== undefined && thumb.upload.state !== "ready"}
            <span class="progress" data-state={thumb.upload.state} data-active={isActive(thumb.upload.state) || undefined}>
              <UploadProgress
                upload={thumb.upload}
                variant="badge"
                onRetry={onRetryUpload === undefined ? undefined : () => onRetryUpload(i)}
              />
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if caption !== undefined && caption.length > 0}
      <div class="caption"><RichText blocks={caption} /></div>
    {/if}
  </div>
</MessageBubble>

<style>
  .media {
    display: grid;
    min-inline-size: 0;
  }

  .grid {
    display: grid;
    gap: var(--wp-space-050);
    margin: 0;
    padding: 0;
    list-style: none;
    inline-size: min(20rem, 70vw);
  }

  .grid[data-count="1"] {
    aspect-ratio: var(--ratio);
  }

  .grid:not([data-count="1"]) {
    grid-template-columns: 1fr 1fr;
  }

  .grid[data-count="3"] .cell:first-child {
    grid-column: 1 / -1;
  }

  .grid:not([data-count="1"]) .cell {
    aspect-ratio: 1;
  }

  .grid[data-count="3"] .cell:first-child {
    aspect-ratio: 2;
  }

  .cell {
    position: relative;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: hidden;
    background: var(--wp-sys-surface-sunken);
  }

  .cell :global(.pressable) {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .face {
    position: relative;
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .picture {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .empty {
    background: var(--wp-sys-surface-sunken);
  }

  .badge {
    position: absolute;
    inset-block-end: var(--wp-space-100);
    inset-inline-start: var(--wp-space-100);
    display: inline-flex;
    gap: var(--wp-space-050);
    align-items: center;
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  .more {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    opacity: 0.85;
  }

  /* A badge in the corner, clear of the time and delivery at the bottom and
     the play badge of a video. */
  .progress {
    position: absolute;
    inset-block-start: var(--wp-space-100);
    inset-inline-end: var(--wp-space-100);
    display: flex;
    pointer-events: none;
  }

  /* A failure has a retry, so it is in the middle, where it is pressed. */
  .progress[data-state="failed"] {
    inset: 0;
    align-items: center;
    justify-content: center;
  }

  .progress :global(button) {
    pointer-events: auto;
  }

  .caption {
    padding: var(--wp-space-200) var(--wp-space-300) 0;
  }
</style>
