<!--
  Photo, video or text evidence for a curse cost or a clear condition (04
  §5.6; D5). It lists what the evidence has to show (the requirements, with
  the ones the map can decide already filled in and marked computed), lets
  the player attach media, and shows each piece on its way: capturing,
  uploading with progress, queued while offline, submitted, or failed with
  Retry. EXIF and location metadata are stripped before upload (D6); the
  thumbnails here are made on the device.

  The media come from pickers the shell provides (NAT-07a): `onPick` gets the
  files and the source they came from, and `sources` says which buttons to
  offer. The component does not capture or upload anything itself.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import MediaPicker from "../actions/MediaPicker.svelte";
  import Tag from "../display/Tag.svelte";
  import ProgressBar from "../display/ProgressBar.svelte";
  import Banner from "../feedback/Banner.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import ChecklistItem from "../inputs/ChecklistItem.svelte";
  import TextField from "../inputs/TextField.svelte";
  import type { CurseCondition } from "./curses.ts";
  import {
    type EvidenceItem,
    type EvidenceSource,
    evidenceState,
    UPLOAD_ICONS,
    UPLOAD_KEYS,
  } from "./evidence.ts";

  interface Props {
    requirements?: readonly CurseCondition[] | undefined;
    items: readonly EvidenceItem[];
    sources?: readonly EvidenceSource[] | undefined;
    multiple?: boolean;
    /** Text evidence that goes with the media. */
    caption?: string;
    /** The pickers need a connection to upload, so say so when it is gone. */
    offline?: boolean | undefined;
    disabled?: boolean;
    /** Files the component's own pickers made (the gallery, the browser). */
    onPick?: ((files: File[], source: EvidenceSource) => void) | undefined;
    /**
     * The shell gets the file itself (the bridge's camera and library, which
     * strip the metadata and make the hash): the buttons only ask for it.
     */
    onRequest?: ((source: EvidenceSource) => void) | undefined;
    onRemove?: ((id: string) => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
    onSubmit?: (() => void) | undefined;
  }

  let {
    requirements = [],
    items,
    sources = ["camera", "library"],
    multiple = true,
    caption = $bindable(""),
    offline = false,
    disabled = false,
    onPick,
    onRequest,
    onRemove,
    onRetry,
    onSubmit,
  }: Props = $props();

  const messages = getMessagesContext();
  const state = $derived(evidenceState(items));
  const busy = $derived(state === "capturing");
  const canAdd = $derived(multiple || items.length === 0);
  const canSubmit = $derived(
    onSubmit !== undefined && items.length > 0 && state !== "capturing" && state !== "failed" && state !== "submitted",
  );
  const SOURCE_LABELS = {
    camera: "game.evidence.takePhoto",
    video: "game.evidence.recordVideo",
    library: "game.evidence.choose",
  } as const;
  const SOURCE_ICONS = {
    camera: "permission.camera",
    video: "evidence.video",
    library: "feed.image",
  } as const;
  const ids = $props.id();
  const summary = $derived(
    messages.resolve({ key: "game.evidence.summary", params: { count: items.length } }),
  );
</script>

<section class="evidence" aria-labelledby={`${ids}-title`} data-state={state}>
  <Text msg={{ key: "game.evidence.title" }} role="headline" as="h3" id={`${ids}-title`} />

  {#if requirements.length > 0}
    <ul class="requirements" aria-label={messages.resolve({ key: "game.evidence.requirements" })}>
      {#each requirements as requirement (requirement.id)}
        <li>
          <ChecklistItem
            label={requirement.label}
            status={requirement.status}
            computed={requirement.computed}
            needsEvidence={requirement.needsEvidence === true && items.length === 0}
          />
        </li>
      {/each}
    </ul>
  {/if}

  {#if offline}
    <Banner tone="warning" title={{ key: "game.evidence.offline.title" }} body={{ key: "game.evidence.offline.body" }} />
  {/if}

  <div class="pickers">
    {#if canAdd}
      {#each sources as source (source)}
        {#if onRequest !== undefined}
          <Button
            label={{ key: SOURCE_LABELS[source] }}
            variant="secondary"
            icon={SOURCE_ICONS[source]}
            fullWidth
            {disabled}
            onPress={() => onRequest(source)}
          />
        {:else if source === "camera"}
          <MediaPicker label={{ key: "game.evidence.takePhoto" }} accept={["image"]} capture="environment" icon="permission.camera" fullWidth {multiple} {disabled} onPick={(files) => onPick?.(files, "camera")} />
        {:else if source === "video"}
          <MediaPicker label={{ key: "game.evidence.recordVideo" }} accept={["video"]} capture="environment" icon="evidence.video" fullWidth {disabled} onPick={(files) => onPick?.(files, "video")} />
        {:else}
          <MediaPicker label={{ key: "game.evidence.choose" }} accept={sources.includes("video") ? ["image", "video"] : ["image"]} {multiple} icon="feed.image" fullWidth {disabled} onPick={(files) => onPick?.(files, "library")} />
        {/if}
      {/each}
    {/if}
  </div>

  {#if items.length === 0}
    <Text msg={{ key: "game.evidence.empty" }} role="body" tone="secondary" />
  {:else}
    <ul class="items" aria-label={summary} aria-busy={busy}>
      {#each items as item (item.id)}
        <li class="item" data-upload={item.upload}>
          <span class="thumb">
            {#if item.src !== undefined}
              <img class="picture" src={item.src} alt={messages.resolve(item.alt)} />
            {:else}
              <span class="blank" aria-hidden="true"><Icon name={item.kind === "video" ? "evidence.video" : "category.photo"} size="lg" /></span>
            {/if}
          </span>
          <span class="meta">
            <span class="status"><Tag
              tone={item.upload === "failed" ? "danger" : item.upload === "submitted" ? "success" : item.upload === "queued" ? "warning" : "neutral"}
              icon={UPLOAD_ICONS[item.upload]}
              label={{ key: UPLOAD_KEYS[item.upload] }}
            /></span>
            {#if item.upload === "uploading" && item.progress !== undefined}
              <ProgressBar
                value={Math.round(item.progress * 100)}
                label={{ key: "game.evidence.progress" }}
                valueText={{ key: "game.evidence.progressValue", params: { percent: Math.round(item.progress * 100) } }}
                thickness="thin"
              />
            {/if}
            {#if item.upload === "failed" && onRetry !== undefined}
              <span class="status"><Button label={{ key: "game.evidence.retry" }} variant="secondary" icon="feed.retry" onPress={() => onRetry(item.id)} /></span>
            {/if}
          </span>
          <span class="item-actions">
            {#if onRemove !== undefined && item.upload !== "submitted"}
              <IconButton icon="feed.trash" label={{ key: "game.evidence.remove", params: { alt: messages.resolve(item.alt) } }} onPress={() => onRemove(item.id)} />
            {/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}

  <TextField label={{ key: "game.evidence.caption" }} bind:value={caption} {disabled} maxlength={200} />

  {#if onSubmit !== undefined}
    <Button
      label={{ key: "game.evidence.submit" }}
      size="lg"
      fullWidth
      disabled={!canSubmit || disabled}
      disabledReason={items.length === 0
      ? { key: "game.evidence.submitNone" }
      : state === "failed"
      ? { key: "game.evidence.submitFailed" }
      : undefined}
      onPress={onSubmit}
    />
  {/if}
</section>

<style>
  .evidence {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .requirements,
  .items {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* The ways to add evidence side by side, equal; stacked when narrow. */
  .pickers {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    gap: var(--wp-space-200);
  }

  .pickers:empty {
    display: none;
  }

  .item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--wp-space-300);
    padding: var(--wp-space-200);
    padding-inline-end: var(--wp-space-100);
    border: 1px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .item[data-upload="failed"] {
    border-style: dashed;
    border-color: var(--wp-sys-status-danger-fg);
  }

  .item[data-upload="queued"] {
    border-style: dashed;
  }

  .thumb {
    display: inline-flex;
    flex: none;
    inline-size: 4rem;
    block-size: 4rem;
    overflow: hidden;
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-sunken);
  }

  .picture {
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .blank {
    display: inline-flex;
    inline-size: 100%;
    align-items: center;
    justify-content: center;
  }

  .meta {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .status {
    display: flex;
  }

  .item-actions {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
  }
</style>
