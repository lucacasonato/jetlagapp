<!--
  What is attached to a message that is not sent yet (04 §5.6): pictures,
  videos and a location, each with a way to remove it and, while its upload
  runs, its progress. The upload starts when the file is attached, so by the
  time the message is sent most of it has arrived (03 §9.6). A failed upload
  has a retry. A picture marked `redactable` has a small "Hide details" chip
  in its bottom corner, which calls `onRedact`; with `redacted` it reads
  "Hidden".
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { AttachmentItem } from "./feed.ts";
  import UploadProgress from "./UploadProgress.svelte";

  interface Props {
    items: readonly AttachmentItem[];
    onRemove?: ((id: string) => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
    /** Opens the redactor on a picture. */
    onRedact?: ((id: string) => void) | undefined;
  }

  const { items, onRemove, onRetry, onRedact }: Props = $props();

  const messages = getMessagesContext();
</script>

{#if items.length > 0}
  <ul class="tray" aria-label={messages.resolve({ key: "feed.attachments.label" })}>
    {#each items as item (item.id)}
      <li class="item" data-kind={item.kind} data-state={item.upload?.state}>
        <span class="thumb">
          {#if item.src !== undefined}
            <img class="picture" src={item.src} alt={messages.resolve(item.name)} draggable="false" />
          {:else}
            <span class="placeholder">
              <Icon name={item.kind === "location" ? "ui.locationPin" : item.kind === "video" ? "feed.video" : "feed.image"} size="lg" />
              <Text msg={item.name} role="caption" tone="secondary" maxLines={1} />
            </span>
          {/if}
          {#if item.redactable === true && onRedact !== undefined}
            <span class="redact" data-redacted={item.redacted === true || undefined}>
              <Pressable
                label={{
                  key: item.redacted === true ? "feed.attachments.redactedLabel" : "feed.attachments.redactLabel",
                  params: { name: messages.resolve(item.name) },
                }}
                radius="pill"
                hitSlop="outset"
                onPress={() => onRedact(item.id)}
              >
                <span class="redact-face">
                  {#if item.redacted === true}
                    <Icon name="ui.check" size="sm" />
                    <span aria-hidden="true"><Text msg={{ key: "feed.attachments.redacted" }} role="caption" tone="inherit" maxLines={1} /></span>
                  {:else}
                    <Icon name="ui.eyeOff" size="sm" />
                  {/if}
                </span>
              </Pressable>
            </span>
          {:else if item.upload !== undefined && item.upload.state !== "ready"}
            <span class="progress">
              <UploadProgress upload={item.upload} variant="ring" onRetry={onRetry === undefined ? undefined : () => onRetry(item.id)} />
            </span>
          {/if}
        </span>
        {#if onRemove !== undefined}
          <span class="remove">
            <Pressable
              label={{ key: "feed.attachments.remove", params: { name: messages.resolve(item.name) } }}
              radius="md"
              hitSlop="none"
              onPress={() => onRemove(item.id)}
            >
              <span class="remove-face"><span class="glyph"><Icon name="ui.close" size="sm" /></span></span>
            </Pressable>
          </span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  /* Takes the width it is given and scrolls; its thumbnails never widen the
     page. The gap is as wide as a remove target reaches past its corner, so
     a target never lies over the next thumbnail. */
  .tray {
    display: flex;
    box-sizing: border-box;
    inline-size: 100%;
    contain: inline-size;
    gap: var(--wp-space-400);
    margin: 0;
    padding: calc(var(--wp-size-target-min) / 2) var(--wp-space-400) var(--wp-space-100) 0;
    overflow-x: auto;
    list-style: none;
  }

  .item {
    position: relative;
    flex: none;
  }

  .thumb {
    position: relative;
    display: block;
    /* Two targets high: a remove target at the corner and a retry button in
       the middle never overlap. */
    inline-size: calc(var(--wp-size-target-min) * 2 + var(--wp-space-200));
    block-size: calc(var(--wp-size-target-min) * 2 + var(--wp-space-200));
    overflow: hidden;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .picture {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .placeholder {
    display: grid;
    gap: var(--wp-space-050);
    place-content: center;
    justify-items: center;
    inline-size: 100%;
    block-size: 100%;
    padding: var(--wp-space-100);
    box-sizing: border-box;
  }

  /* A small chip in the bottom corner: optional, so the picture stays
     recognisable. Its target reaches past it. Once something is hidden it
     says so. */
  .redact {
    position: absolute;
    inset-inline-start: var(--wp-space-100);
    inset-block-end: var(--wp-space-100);
    display: flex;
  }

  .redact-face {
    display: flex;
    align-items: center;
    gap: var(--wp-space-050);
    min-inline-size: calc(var(--wp-size-icon-sm) + var(--wp-space-100) * 2);
    block-size: calc(var(--wp-size-icon-sm) + var(--wp-space-100) * 2);
    padding-inline: var(--wp-space-100);
    box-sizing: border-box;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-ref-black) 62%, transparent);
    color: var(--wp-ref-white);
  }

  .redact[data-redacted] .redact-face {
    padding-inline-end: var(--wp-space-200);
  }



  .progress {

    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* A small × disc centred on the corner, as in Messages. Its full-size
     target reaches half a target above the corner and only the gap past it,
     so it stays clear of the next thumbnail and of a retry button in the
     middle. */
  .remove {
    --disc: calc(var(--wp-size-icon-md) + var(--wp-space-050) * 2);
    --reach: var(--wp-space-400);
    position: absolute;
    inset-block-start: calc(var(--wp-size-target-min) / -2);
    inset-inline-end: calc(var(--reach) * -1);
  }

  .remove-face {
    position: relative;
    display: block;
    inline-size: var(--wp-size-target-min);
    block-size: var(--wp-size-target-min);
    color: var(--wp-sys-text-inverse);
  }

  .remove-face::before,
  .glyph {
    position: absolute;
    inset-block: calc((var(--wp-size-target-min) - var(--disc)) / 2);
    inset-inline-start: calc(var(--wp-size-target-min) - var(--reach) - var(--disc) / 2);
    inset-inline-end: calc(var(--reach) - var(--disc) / 2);
  }

  .remove-face::before {
    box-sizing: border-box;
    border: var(--wp-space-050) solid var(--wp-sys-surface-base);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-inverse);
    content: "";
  }

  .glyph {
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
