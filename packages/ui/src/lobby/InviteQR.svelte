<!--
  A QR code that opens the invite link, styled as a boarding pass (04 §5.4).
  The code encodes the `url` it is given (the server issues it, SRV-06). The
  same information is always written next to it: the short join code and the
  link, so the QR is never the only way in. The code is dark on a light field
  in every theme, because scanners need it.

  States: `valid`, `expired` (the code is crossed out and cannot be scanned,
  with a button to make a new one) and `regenerating`. `onDisplay` is called
  with true while a valid code is on screen and false when it goes, so the
  native shell can raise the screen brightness for the scan.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import { type UserText, userText } from "../msg.ts";
  import { qrDrawing } from "./qr.ts";

  interface Props {
    url: string;
    roomName: UserText;
    /** The short code people can type instead. */
    code?: string | undefined;
    expiresAt?: Temporal.Instant | undefined;
    state?: "valid" | "expired" | "regenerating";
    size?: "md" | "lg";
    onRegenerate?: (() => void) | undefined;
    onDisplay?: ((showing: boolean) => void) | undefined;
  }

  const {
    url,
    roomName,
    code,
    expiresAt,
    state = "valid",
    size = "md",
    onRegenerate,
    onDisplay,
  }: Props = $props();

  const messages = getMessagesContext();
  const drawing = $derived(qrDrawing(url));
  const quiet = 4;
  const side = $derived(drawing.size + quiet * 2);
  const name = $derived({
    key: "lobby.invite.qrLabel",
    params: { room: messages.resolve(roomName) },
  });

  $effect(() => {
    if (state !== "valid" || onDisplay === undefined) return;
    onDisplay(true);
    return () => onDisplay(false);
  });
</script>

<article class="pass" data-state={state} data-size={size}>
  <header class="head">
    <Heading msg={{ key: "lobby.invite.title", params: { room: messages.resolve(roomName) } }} level={3} tone="inherit" />
  </header>
  <div class="body">
    <div class="qr" data-state={state}>
      <svg
        class="code"
        viewBox="{-quiet} {-quiet} {side} {side}"
        role="img"
        aria-label={messages.resolve(name)}
        shape-rendering="crispEdges"
      >
        <rect x={-quiet} y={-quiet} width={side} height={side} class="field" />
        <path d={drawing.path} class="ink" />
      </svg>
      {#if state === "regenerating"}
        <span class="cover"><Spinner label={{ key: "lobby.invite.regenerating" }} /></span>
      {:else if state === "expired"}
        <span class="cover expired" aria-hidden="true"></span>
      {/if}
    </div>
    <div class="facts">
      {#if code !== undefined}
        <div>
          <span class="row"><Text msg={{ key: "lobby.invite.code" }} role="caption" tone="secondary" /></span>
          <span class="row code-text"><Text msg={userText(code)} role="timerM" numeric selectable /></span>
        </div>
      {/if}
      <div>
        <span class="row"><Text msg={{ key: "lobby.invite.link" }} role="caption" tone="secondary" /></span>
        <span class="row url"><Text msg={userText(url)} role="callout" selectable /></span>
      </div>
      {#if state === "expired"}
        <div>
          <span class="row"><Text msg={{ key: "lobby.invite.expired" }} role="bodyStrong" tone="danger" /></span>
        </div>
      {:else if expiresAt !== undefined}
        <div>
          <span class="row"><Text msg={{ key: "lobby.invite.expires", params: { at: expiresAt } }} role="callout" tone="secondary" /></span>
        </div>
      {/if}
    </div>
  </div>
  {#if state !== "valid" && onRegenerate !== undefined}
    <footer class="foot">
      <Button
        label={{ key: "lobby.invite.regenerate" }}
        variant={state === "expired" ? "primary" : "secondary"}
        loading={state === "regenerating"}
        onPress={onRegenerate}
      />
    </footer>
  {/if}
</article>

<style>
  .pass {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    max-inline-size: 28rem;
    border: var(--wp-border-frame-card) solid var(--wp-sys-surface-inverse);
    border-radius: var(--wp-radius-card);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    overflow: hidden;
  }

  .head {
    padding: var(--wp-space-300) var(--wp-space-400);
    /* The inverse pair, not the badge field: on a dark sheet the field is
       the sheet colour and the band would disappear. */
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  /* The tear line between the stub and the code. */
  .body {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-400);
    padding: var(--wp-space-400);
  }

  .body:not(:last-child) {
    border-block-end: var(--wp-border-frame-chip) dashed var(--wp-sys-border-default);
  }

  .qr {
    position: relative;
    flex: none;
    inline-size: 10rem;
    line-height: 0;
  }

  .pass[data-size="lg"] .qr {
    inline-size: 14rem;
  }

  .code {
    inline-size: 100%;
    block-size: auto;
  }

  .field {
    fill: var(--wp-sys-surface-badge-frame);
  }

  .ink {
    fill: var(--wp-sys-surface-badge-field);
  }

  .qr[data-state="expired"] .code,
  .qr[data-state="regenerating"] .code {
    opacity: 0.25;
  }

  .cover {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--wp-sys-text-primary);
  }

  /* Expired: crossed out, so it reads without colour. */
  .cover.expired {
    background:
      linear-gradient(to top right, transparent calc(50% - 2px), var(--wp-sys-status-danger-fg) calc(50% - 2px) calc(50% + 2px), transparent calc(50% + 2px)),
      linear-gradient(to bottom right, transparent calc(50% - 2px), var(--wp-sys-status-danger-fg) calc(50% - 2px) calc(50% + 2px), transparent calc(50% + 2px));
  }

  .facts {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-inline-size: 10rem;
    margin: 0;
  }

  .row {
    display: block;
  }

  /* The link may break anywhere, and Text must not undo that: with its own
     `break-word` the link's full length becomes the card's narrowest width,
     which pushed the card past a phone screen. */
  .url,
  .url :global(.text) {
    overflow-wrap: anywhere;
  }

  /* The join code is read out: it stays on one line. */
  .code-text :global(.text) {
    white-space: nowrap;
  }

  .foot {
    padding: var(--wp-space-300) var(--wp-space-400);
  }
</style>
