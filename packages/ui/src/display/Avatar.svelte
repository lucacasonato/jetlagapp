<!--
  A player's identity (04 §5.3): a picture, or their initials when there is
  none or it fails to load. The name is user text and names the avatar for
  assistive technology, with the presence ("Mira, online") when it is shown;
  `decorative` hides it where the name is written next to it.

  The ring marks the role: a solid ring for seekers and a dashed ring for the
  hider, so the two differ without colour. Presence is a dot whose shape
  changes too: filled (online), half (away), hollow (offline). `loading`
  shows a placeholder, `offline` greys the avatar out.
-->
<script lang="ts" module>
  const PRESENCE_KEYS = {
    online: "a11y.avatar.online",
    away: "a11y.avatar.away",
    offline: "a11y.avatar.offline",
  } as const;
</script>

<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import type { UserText } from "../msg.ts";
  import { initials } from "./initials.ts";

  interface Props {
    name: UserText;
    /** Picture URL. Initials show when it is missing or fails to load. */
    src?: string | undefined;
    size?: "xs" | "sm" | "md" | "lg" | "xl";
    ring?: "none" | "seeker" | "hider";
    presence?: "online" | "away" | "offline" | undefined;
    loading?: boolean;
    offline?: boolean;
    decorative?: boolean;
  }

  const {
    name,
    src,
    size = "md",
    ring = "none",
    presence,
    loading = false,
    offline = false,
    decorative = false,
  }: Props = $props();

  const messages = getMessagesContext();

  let failed = $state(false);
  let loaded = $state(false);
  $effect(() => {
    void src;
    failed = false;
    loaded = false;
  });

  const text = $derived(messages.resolve(name));
  const letters = $derived(initials(text, messages.locale));
  const showImage = $derived(src !== undefined && !failed);
  const label = $derived(
    presence === undefined
      ? text
      : messages.resolve({ key: PRESENCE_KEYS[presence], params: { name: text } }),
  );
</script>

<span
  class="avatar"
  data-size={size}
  data-ring={ring}
  data-offline={offline || undefined}
  data-loading={loading || (showImage && !loaded) || undefined}
  role={decorative ? undefined : "img"}
  aria-label={decorative ? undefined : label}
  aria-hidden={decorative ? "true" : undefined}
>
  {#if loading}
    <span class="placeholder"></span>
  {:else}
    <span class="face">
      {#if showImage}
        <img
          class="picture"
          {src}
          alt=""
          draggable="false"
          onload={() => (loaded = true)}
          onerror={() => (failed = true)}
        />
      {/if}
      {#if !showImage || !loaded}
        <span class="initials" dir="auto" aria-hidden="true">{letters}</span>
      {/if}
    </span>
  {/if}
  {#if presence !== undefined && !loading}
    <span class="presence" data-presence={presence} aria-hidden="true"></span>
  {/if}
</span>

<style>
  .avatar {
    --size: var(--wp-size-avatar-md);
    position: relative;
    display: inline-flex;
    flex: none;
    inline-size: var(--size);
    block-size: var(--size);
    border-radius: 50%;
    font-family: var(--wp-font-ui);
  }

  .avatar[data-size="xs"] {
    --size: var(--wp-size-avatar-xs);
  }

  .avatar[data-size="sm"] {
    --size: var(--wp-size-avatar-sm);
  }

  .avatar[data-size="lg"] {
    --size: var(--wp-size-avatar-lg);
  }

  .avatar[data-size="xl"] {
    --size: var(--wp-size-avatar-xl);
  }

  .face,
  .placeholder {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: 100%;
    block-size: 100%;
    overflow: hidden;
    border-radius: 50%;
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .placeholder {
    background: var(--wp-sys-surface-sunken);
  }

  .avatar[data-loading] .placeholder,
  .avatar[data-loading] .face {
    animation: pulse calc(var(--wp-motion-duration-deliberate) * 4) ease-in-out infinite alternate;
  }

  .picture {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  .initials {
    font-size: calc(var(--size) * 0.4);
    font-weight: 700;
    line-height: 1;
    unicode-bidi: isolate;
    user-select: none;
  }

  .avatar[data-size="xs"] .initials {
    font-size: calc(var(--size) * 0.45);
  }

  .avatar[data-offline] .face {
    filter: grayscale(1);
    opacity: 0.6;
  }

  /* The ring sits outside the picture, with a gap. */
  .avatar[data-ring="seeker"]::before,
  .avatar[data-ring="hider"]::before {
    content: "";
    position: absolute;
    inset: calc(var(--wp-space-050) * -2);
    border-radius: 50%;
    border: var(--wp-space-050) solid var(--wp-accent);
    pointer-events: none;
  }

  .avatar[data-ring="hider"]::before {
    border-style: dashed;
  }

  .presence {
    position: absolute;
    inset-block-end: 0;
    inset-inline-end: 0;
    box-sizing: border-box;
    inline-size: max(25%, 8px);
    block-size: max(25%, 8px);
    border: var(--wp-space-050) solid var(--wp-sys-surface-base);
    border-radius: 50%;
    background: var(--wp-sys-status-success-fg);
  }

  .presence[data-presence="away"] {
    background: linear-gradient(90deg, var(--wp-sys-status-warning-fg) 50%, var(--wp-sys-surface-base) 50%);
  }

  .presence[data-presence="offline"] {
    background: var(--wp-sys-surface-base);
    box-shadow: inset 0 0 0 var(--wp-space-050) var(--wp-sys-text-secondary);
  }

  @keyframes pulse {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.55;
    }
  }
</style>
