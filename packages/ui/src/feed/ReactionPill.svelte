<!--
  The quick reactions (03 §6.2): the viewer's six default emoji in a pill, and
  a "+" for the full picker. It sits above a message held on a phone and above
  the hovered message on the web.

  An emoji the viewer already reacted with is ringed and pressed; pressing it
  takes the reaction back. The pill is a toolbar: Tab reaches it once, the
  arrow keys, Home and End move along it. The emoji pop in one after another
  (none with reduced motion).
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";

  interface Props {
    emoji: readonly string[];
    /** The emoji the viewer has already reacted with. */
    selected?: readonly string[];
    onPick: (emoji: string) => void;
    /** Opens the full picker. Without it there is no "+". */
    onMore?: (() => void) | undefined;
    /** Marks the first emoji for the layer's first focus. */
    initialFocus?: boolean;
  }

  const { emoji, selected = [], onPick, onMore, initialFocus = false }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  let active = $state(0);
  let bar = $state<HTMLElement>();

  const count = $derived(emoji.length + (onMore === undefined ? 0 : 1));

  function buttons(): HTMLButtonElement[] {
    return Array.from(bar?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  }

  function move(to: number): void {
    const next = ((to % count) + count) % count;
    active = next;
    buttons()[next]?.focus();
  }

  function keydown(event: KeyboardEvent): void {
    const rtl = !!bar && getComputedStyle(bar).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) move(active + 1);
    else if (event.key === back) move(active - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(count - 1);
    else return;
    event.preventDefault();
  }
</script>

<div
  bind:this={bar}
  class="pill"
  data-look={look.value}
  role="toolbar"
  aria-label={messages.resolve({ key: "feed.reaction.pickerLabel" })}
  aria-orientation="horizontal"
  tabindex="-1"
  onkeydown={keydown}
>
  {#each emoji as item, index (item)}
    <button
      type="button"
      class="choice"
      style:--i={index}
      data-selected={selected.includes(item) || undefined}
      data-initial-focus={(initialFocus && index === 0) || undefined}
      aria-label={messages.resolve({ key: "feed.reaction.pick", params: { emoji: item } })}
      aria-pressed={selected.includes(item)}
      tabindex={active === index ? 0 : -1}
      onfocus={() => (active = index)}
      onclick={() => onPick(item)}
    >
      <span class="glyph" aria-hidden="true">{item}</span>
    </button>
  {/each}
  {#if onMore !== undefined}
    <button
      type="button"
      class="more"
      style:--i={emoji.length}
      aria-label={messages.resolve({ key: "feed.reaction.more" })}
      aria-haspopup="dialog"
      tabindex={active === emoji.length ? 0 : -1}
      onfocus={() => (active = emoji.length)}
      onclick={() => onMore()}
    >
      <Icon name="ui.add" size="md" />
    </button>
  {/if}
</div>

<style>
  /* Each emoji sits in a fixed box well inside its slot, so the hover and
     selected circle (the slot) stays at least 8 px wider than the emoji in
     any emoji font: phones 36 px in 46 px, the web 32 px in 44 px. The pill
     pads every side by the same small step as the gap between slots. */
  .pill {
    --cell: 2.875rem;
    --glyph: 2.25rem;
    display: inline-flex;
    align-self: flex-start;
    inline-size: max-content;
    max-inline-size: 100%;
    box-sizing: border-box;
    align-items: center;
    gap: var(--wp-space-050);
    padding: var(--wp-space-050);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-3-shadow);
    outline: none;
    animation: pill-in var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
    transform-origin: var(--pill-origin, 50% 100%);
  }

  /* iOS: a translucent material over the blurred chat. */
  .pill[data-look="ios"] {
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 82%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(1.6);
    backdrop-filter: blur(24px) saturate(1.6);
  }

  .pill[data-look="android"] {
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .pill[data-look="web"] {
    --cell: 2.75rem;
    --glyph: 2rem;
  }

  :global([data-theme="sunlight"]) .pill {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .choice,
  .more {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: var(--cell);
    block-size: var(--cell);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    animation: pop var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
    animation-delay: calc(var(--i) * var(--wp-motion-duration-fast) / 8);
  }

  /* Emoji fonts draw from 1 em (Apple) to about 1.2 em (Noto, Segoe) wide:
     at 85 % of the box the widest still fits it. */
  .glyph {
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--glyph);
    block-size: var(--glyph);
    font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
    font-size: calc(var(--glyph) * 0.85);
    line-height: 1;
    transition: scale var(--wp-motion-duration-fast) var(--wp-motion-easing-out);
  }

  /* The viewer's own reaction sits on a soft tint, as in WhatsApp. */
  .choice[data-selected] {
    background: color-mix(in srgb, var(--wp-accent) 18%, transparent);
  }

  .more {
    background: var(--wp-sys-role-neutral-container);
    color: var(--wp-sys-text-secondary);
  }

  @media (hover: hover) {
    .choice:hover .glyph {
      scale: 1.08;
    }

    .choice:hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }

    .more:hover {
      background: color-mix(in srgb, currentColor 12%, var(--wp-sys-role-neutral-container));
    }

    .choice[data-selected]:hover {
      background: color-mix(in srgb, var(--wp-accent) 24%, transparent);
    }
  }

  .choice:active .glyph {
    scale: 1.12;
  }

  .choice:focus-visible,
  .more:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  @keyframes pill-in {
    from {
      opacity: 0;
      scale: 0.6;
    }
  }

  @keyframes pop {
    from {
      opacity: 0;
      scale: 0.3;
    }
  }
</style>
