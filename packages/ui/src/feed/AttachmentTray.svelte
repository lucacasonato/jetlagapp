<!--
  What is attached to a message that is not sent yet (04 §5.6): pictures,
  videos and a location, each with a way to remove it and, while its upload
  runs, its progress. The upload starts when the file is attached, so by the
  time the message is sent most of it has arrived (03 §9.6). A failed upload
  has a retry.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { AttachmentItem } from "./feed.ts";
  import UploadProgress from "./UploadProgress.svelte";

  interface Props {
    items: readonly AttachmentItem[];
    onRemove?: ((id: string) => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
  }

  const { items, onRemove, onRetry }: Props = $props();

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
          {#if item.upload !== undefined && item.upload.state !== "ready"}
            <span class="progress">
              <UploadProgress upload={item.upload} variant="ring" onRetry={onRetry === undefined ? undefined : () => onRetry(item.id)} />
            </span>
          {/if}
        </span>
        {#if onRemove !== undefined}
          <span class="remove">
            <IconButton
              icon="ui.close"
              variant="filled"
              label={{ key: "feed.attachments.remove", params: { name: messages.resolve(item.name) } }}
              onPress={() => onRemove(item.id)}
            />
          </span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .tray {
    display: flex;
    gap: var(--wp-space-200);
    margin: 0;
    padding: var(--wp-space-100) 0;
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
    inline-size: 5rem;
    block-size: 5rem;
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
    place-items: center;
    inline-size: 100%;
    block-size: 100%;
    padding: var(--wp-space-100);
    box-sizing: border-box;
  }

  .progress {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .remove {
    position: absolute;
    inset-block-start: calc(var(--wp-space-200) * -1);
    inset-inline-end: calc(var(--wp-space-200) * -1);
  }
</style>
