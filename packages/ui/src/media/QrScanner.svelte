<!--
  In-app scanning of a QR code, for joining a room (04 §5.3). It shows what
  its `source` reports (see `qr.ts`): web sources draw the camera in a
  viewfinder, the native source opens the system scanner. The component never
  touches the camera or the bridge itself.

  States: `permission` (a short explanation and the button that asks for the
  camera), `scanning`, `result` and `error` (camera blocked, camera not
  supported, or a failed start). Entering the code by hand is offered in every
  state, because a camera is never guaranteed.

  `onResult` runs once with the text of the code. Scanning stops when the
  component goes away. `torch` is shown only when the camera has one.
-->
<script lang="ts">
  import { tick, untrack } from "svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { sessionRef } from "../context/session-messages.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { QrFailure, QrSource } from "./qr.ts";

  interface Props {
    source: QrSource;
    onResult: (text: string) => void;
    /** The alternative to scanning: the user types the code. */
    onManual: () => void;
    /** Ask for the camera at once instead of showing the explanation first. */
    autoStart?: boolean;
    /** The torch is on. */
    torch?: boolean;
  }

  let { source, onResult, onManual, autoStart = false, torch = $bindable(false) }: Props =
    $props();

  const messages = getMessagesContext();
  const look = useLook();

  type Status = "permission" | "scanning" | "result" | "error";
  let status = $state<Status>("permission");
  let failure = $state<QrFailure>("failed");
  let torchAvailable = $state(false);
  let video = $state<HTMLVideoElement>();
  let running: AbortController | undefined;

  function stop(): void {
    running?.abort();
    running = undefined;
  }

  async function start(): Promise<void> {
    stop();
    const control = new AbortController();
    running = control;
    status = "scanning";
    torch = false;
    torchAvailable = false;
    // The preview element exists once the state has rendered.
    await tick();
    try {
      const text = await source.scan({
        video,
        signal: control.signal,
        onReady: (info) => (torchAvailable = info.torch),
      });
      if (control.signal.aborted) return;
      if (text === null) {
        status = "permission";
        return;
      }
      status = "result";
      onResult(text);
    } catch (error) {
      if (control.signal.aborted) return;
      failure = error instanceof Error && "failure" in error
        ? (error.failure as QrFailure)
        : "failed";
      status = "error";
    }
  }

  async function toggleTorch(): Promise<void> {
    const next = !torch;
    torch = (await source.setTorch?.(next)) ?? false;
  }

  $effect(() => {
    if (autoStart) untrack(() => void start());
    return stop;
  });

  const errorTitle = $derived(
    sessionRef(failure === "denied" ? "scanDeniedTitle" : "scanUnsupportedTitle"),
  );
  const errorBody = $derived(
    sessionRef(failure === "denied" ? "scanDeniedBody" : "scanUnsupportedBody"),
  );
</script>

<section class="scanner" data-look={look.value} data-status={status} data-failure={status === "error" ? failure : undefined}>
  <div class="view">
    {#if status === "permission"}
      <EmptyState
        icon="ui.info"
        title={sessionRef("scanPermissionTitle")}
        body={sessionRef("scanPermissionBody")}
        action={{ label: sessionRef("scanAllow"), variant: "primary", onPress: () => void start() }}
      />
    {:else if status === "error"}
      <EmptyState
        icon="ui.error"
        title={errorTitle}
        body={errorBody}
        action={failure === "unsupported"
        ? undefined
        : { label: sessionRef("scanAllow"), variant: "primary", onPress: () => void start() }}
      />
    {:else}
      <div
        class="finder"
        role="group"
        aria-label={messages.resolve(sessionRef("scanViewfinder"))}
      >
        {#if source.kind === "camera"}
          <!-- Nobody speaks in the preview, and the code is not sound. -->
          <!-- svelte-ignore a11y_media_has_caption -->
          <video bind:this={video} class="preview" muted playsinline aria-hidden="true"></video>
        {/if}
        <span class="frame" aria-hidden="true"></span>
        {#if status === "result"}
          <span class="found"><Icon name="ui.success" size="xl" /></span>
        {/if}
        {#if torchAvailable && status === "scanning"}
          <span class="torch">
            <IconButton
              icon="ui.torch"
              label={sessionRef("scanTorch")}
              variant="tonal"
              selected={torch}
              onPress={() => void toggleTorch()}
            />
          </span>
        {/if}
      </div>
      <p class="status" role="status">
        <Text
          msg={sessionRef(status === "result" ? "scanFound" : "scanHint")}
          role="callout"
          tone="inherit"
        />
      </p>
    {/if}
  </div>
  <div class="manual">
    <Button label={sessionRef("scanEnterCode")} variant="secondary" size="lg" fullWidth onPress={onManual} />
  </div>
</section>

<style>
  .scanner {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    padding: var(--wp-space-400);
    color: var(--wp-sys-text-primary);
  }

  .view {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-300);
    min-block-size: 0;
  }

  .finder {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: min(100%, 22rem);
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--wp-radius-xl);
    /* The camera is dark whatever the theme. */
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  .scanner[data-look="ios"] .finder {
    border-radius: var(--wp-radius-xl);
  }

  .preview {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  /* Four corners and no more: the code is read from the whole frame. */
  .frame {
    position: relative;
    inline-size: 70%;
    aspect-ratio: 1;
    border-radius: var(--wp-radius-lg);
    border: 3px solid currentColor;
    opacity: 0.85;
    mask: linear-gradient(currentColor 0 0) top left / 28% 28% no-repeat,
      linear-gradient(currentColor 0 0) top right / 28% 28% no-repeat,
      linear-gradient(currentColor 0 0) bottom left / 28% 28% no-repeat,
      linear-gradient(currentColor 0 0) bottom right / 28% 28% no-repeat;
  }

  .found {
    position: absolute;
    display: inline-flex;
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .torch {
    position: absolute;
    inset-block-end: var(--wp-space-200);
    inset-inline-end: var(--wp-space-200);
  }

  .status {
    margin: 0;
    text-align: center;
  }

  .manual {
    inline-size: min(100%, 22rem);
    margin-inline: auto;
  }
</style>
