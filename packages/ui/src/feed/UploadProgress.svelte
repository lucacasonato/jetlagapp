<!--
  Progress of a resumable upload (04 §5.6, 03 §9.6): waiting for the network,
  uploading, paused, failed with a retry, processing on the server, ready.
  `ring` is for an attachment: a disc over the middle of the picture. `badge`
  is for a picture in a bubble: a small one in the corner, with the same
  states, so a file that waits or uploads does not cover what it shows; only
  a failure, which asks for a retry, is the disc in the middle. `bar` is for
  a voice message and the tray. The state is always written (as the name of
  the badge, for one that is only an icon), so the colour is never the only
  signal. Progress is announced by the progress element, not by this text.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import ProgressBar from "../display/ProgressBar.svelte";
  import ProgressRing from "../display/ProgressRing.svelte";
  import Spinner from "../display/Spinner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatBytes } from "../format/formatters.ts";
  import type { UploadInfo } from "./feed.ts";
  import { percent, UPLOAD_ICONS, uploadKey } from "./upload.ts";

  interface Props {
    upload: UploadInfo;
    variant?: "ring" | "badge" | "bar";
    /** What is uploading, for the progress name: "Photo 2". */
    name?: string | undefined;
    onRetry?: (() => void) | undefined;
  }

  const { upload, variant = "bar", onRetry }: Props = $props();

  const messages = getMessagesContext();
  const value = $derived(percent(upload));
  const icon = $derived(UPLOAD_ICONS[upload.state]);
  const stateText = $derived({ key: uploadKey(upload) });
  // A failure is the disc in the middle, in a bubble too: it has the retry.
  const disc = $derived(variant === "ring" || (variant === "badge" && upload.state === "failed"));
  const sizeText = $derived(
    upload.sentBytes !== undefined && upload.totalBytes !== undefined &&
      (upload.state === "uploading" || upload.state === "paused")
      ? {
        key: "feed.upload.size",
        params: {
          sent: formatBytes(messages.formatContext, upload.sentBytes),
          total: formatBytes(messages.formatContext, upload.totalBytes),
        },
      }
      : undefined,
  );
  const valueText = $derived(
    value === undefined ? undefined : { key: "feed.upload.percent", params: { percent: value } },
  );
</script>

{#if upload.state !== "ready"}
  <div class="upload" data-variant={disc ? "ring" : variant} data-state={upload.state}>
    {#if disc}
      {#if upload.state === "failed" && onRetry !== undefined}
        <span class="retry">
          <IconButton icon="feed.retry" variant="filled" label={{ key: "common.action.retry" }} onPress={onRetry} />
          {#if icon !== undefined}
            <span class="failed"><Icon name={icon} size="sm" label={stateText} /></span>
          {/if}
        </span>
      {:else}
        <span class="ring">
          {#if upload.state === "uploading" || upload.state === "paused"}
            <ProgressRing {value} size="lg" tone="accent" label={stateText} {valueText}>
              {#if upload.state === "paused" && icon !== undefined}<Icon name={icon} size="sm" />{/if}
            </ProgressRing>
          {:else if upload.state === "processing"}
            <Spinner size="md" label={stateText} />
          {:else if icon !== undefined}
            <Icon name={icon} size="md" label={stateText} />
          {/if}
        </span>
      {/if}
    {:else if variant === "badge"}
      <span class="ring badge">
        {#if upload.state === "uploading" || upload.state === "paused"}
          <ProgressRing {value} size="sm" tone="accent" label={stateText} {valueText} />
        {:else if upload.state === "processing"}
          <Spinner size="sm" label={stateText} />
        {:else if icon !== undefined}
          <Icon name={icon} size="sm" label={stateText} />
        {/if}
      </span>
    {:else}
      <div class="line">
        {#if upload.state === "processing"}
          <Spinner size="sm" />
        {:else if icon !== undefined}
          <Icon name={icon} size="sm" />
        {/if}
        <Text msg={stateText} role="footnote" tone="inherit" />
        {#if value !== undefined && upload.state === "uploading"}
          <Text msg={valueText!} role="footnote" tone="inherit" numeric />
        {/if}
        {#if upload.state === "failed" && onRetry !== undefined}
          <Button label={{ key: "common.action.retry" }} variant="ghost" icon="feed.retry" onPress={onRetry} />
        {/if}
      </div>
      {#if upload.state === "uploading" || upload.state === "paused"}
        <ProgressBar {value} thickness="thin" label={stateText} {valueText} tone={upload.state === "paused" ? "warning" : "accent"} />
      {/if}
      {#if sizeText !== undefined}
        <Text msg={sizeText} role="caption" tone="secondary" numeric />
      {/if}
    {/if}
  </div>
{/if}

<style>
  .upload {
    display: grid;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    color: var(--wp-sys-text-secondary);
  }

  .upload[data-state="failed"] {
    color: var(--wp-sys-status-danger-fg);
  }

  /* Over a picture: a dark disc with a light ring, as photo apps draw an
     upload. */
  .upload[data-variant="ring"] {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--wp-sys-text-inverse);
  }

  .ring {
    --wp-accent: var(--wp-sys-text-on-overlay);
    --wp-sys-surface-sunken: color-mix(in srgb, var(--wp-sys-text-on-overlay) 30%, transparent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-target-min);
    block-size: var(--wp-size-target-min);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-overlay);
    color: var(--wp-sys-text-on-overlay);
  }

  /* A badge in the corner of a picture: the disc is as small as its icon. */
  .ring.badge {
    inline-size: auto;
    block-size: auto;
    padding: var(--wp-space-100);
  }

  .retry {
    position: relative;
    display: inline-flex;
  }

  /* The failure stays visible and named next to the retry button. */
  .failed {
    position: absolute;
    inset-block-start: calc(var(--wp-space-050) * -1);
    inset-inline-end: calc(var(--wp-space-050) * -1);
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-status-danger-fg);
    pointer-events: none;
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    align-items: center;
  }
</style>
