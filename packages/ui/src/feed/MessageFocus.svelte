<!--
  What a long press on a message opens on a phone (iOS and Android looks,
  03 §6.2): the chat blurs and dims, the message lifts where it was (moved
  only as far as it must to fit), the quick reactions sit above it and its
  actions below. "+" opens the full picker as a sheet; the message and the
  pill move up above it.

  It is a modal layer: focus starts on the first reaction, Tab stays inside,
  Escape or a tap outside closes it, and focus goes back where it was. The
  lifted message is a picture of the real one (a copy of its markup, hidden
  from assistive technology); the dialog is named after the message.

  The actions follow the menu pattern: the arrow keys, Home and End move
  through them, and a destructive one is red and says so in words.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { MenuItem } from "../overlays/menu.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import { pixels } from "../overlays/anchored.ts";
  import { DETENT_SHARE } from "../overlays/detents.ts";
  import EmojiPicker from "./EmojiPicker.svelte";
  import { layoutFocus, type FocusLayout } from "./focus-layout.ts";
  import ReactionPill from "./ReactionPill.svelte";

  interface Props {
    open?: boolean;
    /** The bubble that was pressed. */
    source: HTMLElement | undefined;
    /** Names the layer: the message's author and time. */
    label: string;
    own?: boolean;
    /** The pill's emoji. Without `onReact` there is no pill. */
    reactions?: readonly string[];
    /** The emoji the viewer has already reacted with. */
    selected?: readonly string[];
    items?: readonly MenuItem[];
    /** Opened by a press that is still down (a long press). */
    held?: boolean;
    onReact?: ((emoji: string) => void) | undefined;
    onSelect?: ((id: string) => void) | undefined;
  }

  let {
    open = $bindable(false),
    source,
    label,
    own = false,
    reactions = [],
    selected = [],
    items = [],
    held = false,
    onReact,
    onSelect,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();

  let picking = $state(false);
  let stage = $state<HTMLElement>();
  let safeBox = $state<HTMLElement>();
  let copyHost = $state<HTMLElement>();
  let pillHeight = $state(0);
  let pillWidth = $state(0);
  let menuHeight = $state(0);
  let menuWidth = $state(0);
  let layout = $state.raw<FocusLayout>();
  /** Where the bubble was, in the layer, when the layer opened. */
  let from = $state.raw<{ x: number; y: number; width: number; height: number }>();
  /** The parts have moved from the bubble to their places (a frame after placing). */
  let risen = $state(false);
  /** The pressed bubble's own colours and corners, measured. */
  let copyLook = $state.raw<{ background: string; color: string; radius: string; border: string }>();

  function close(): void {
    picking = false;
    open = false;
  }

  // A long press opens the layer under the finger. Lifting it is still that
  // press: the browser follows the release with a mouse down, up and click
  // (and Android with a context menu) at the same spot, which would land on
  // the backdrop or a reaction and close the layer at once. Until a moment
  // after the release, those are swallowed. A tap after that closes it.
  const SETTLE_MS = 400;
  $effect(() => {
    if (!open || !held) return;
    let guarding = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const swallow = (event: Event): void => {
      if (!guarding) return;
      // A click from the keyboard (Enter, Space) has no pointer behind it.
      if (event.type === "click" && (event as MouseEvent).detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // A new press is a new gesture, even if the release went unseen.
    const press = (): void => {
      clearTimeout(timer);
      guarding = false;
    };
    const release = (event: Event): void => {
      if (!guarding) return;
      // No mouse events or click follow a touch whose end is cancelled.
      if (event.type === "touchend") event.preventDefault();
      clearTimeout(timer);
      timer = setTimeout(() => (guarding = false), SETTLE_MS);
    };
    const swallowed = ["mousedown", "mouseup", "click", "contextmenu"] as const;
    const released = ["pointerup", "pointercancel", "touchend", "touchcancel"] as const;
    for (const type of swallowed) globalThis.addEventListener(type, swallow, true);
    for (const type of released) {
      globalThis.addEventListener(type, release, { capture: true, passive: false });
    }
    // Added after this press's own events have gone by.
    const armed = setTimeout(() => globalThis.addEventListener("pointerdown", press, true));
    return () => {
      clearTimeout(timer);
      clearTimeout(armed);
      globalThis.removeEventListener("pointerdown", press, true);
      for (const type of swallowed) globalThis.removeEventListener(type, swallow, true);
      for (const type of released) globalThis.removeEventListener(type, release, true);
    };
  });

  // The copy of the bubble, made once per opening. It stays through the
  // close, so the message settles back into place rather than vanishing; it
  // goes with the layer. Whatever the last opening placed is forgotten first,
  // so nothing is drawn where it was.
  $effect(() => {
    if (!open || !source || !copyHost || !stage) return;
    layout = undefined;
    risen = false;
    const layer = stage.closest<HTMLElement>("[data-wp-layer]") ?? stage;
    const box = source.getBoundingClientRect();
    const origin = layer.getBoundingClientRect();
    from = { x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height };
    const copy = source.cloneNode(true) as HTMLElement;
    const style = getComputedStyle(source);
    for (const element of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
      element.removeAttribute("id");
      element.removeAttribute("tabindex");
      element.removeAttribute("data-lifted");
    }
    copy.removeAttribute("role");
    copy.removeAttribute("aria-label");
    // Its colours and corners come from the message around it, which the
    // copy no longer has: the host carries them (`.lifted` below).
    copyLook = {
      background: style.backgroundColor,
      color: style.color,
      radius: style.borderRadius,
      border: `${style.borderWidth} ${style.borderStyle} ${style.borderColor}`,
    };
    copy.inert = true;
    copyHost.replaceChildren(copy);
  });

  // Where everything goes: computed again when the parts have their sizes
  // and when the picker opens.
  $effect(() => {
    if (!open || from === undefined || !safeBox || !stage) return;
    const layer = stage.closest<HTMLElement>("[data-wp-layer]") ?? stage;
    const area = layer.getBoundingClientRect();
    const safe = safeBox.getBoundingClientRect();
    layout = layoutFocus({
      bubble: from,
      safe: {
        top: safe.top - area.top,
        bottom: safe.bottom - area.top,
        left: safe.left - area.left,
        right: safe.right - area.left,
      },
      pill: onReact === undefined ? undefined : { width: pillWidth, height: pillHeight },
      menu: picking || items.length === 0 ? undefined : { width: menuWidth, height: menuHeight },
      // The picker sheet opens at its tall detent: what is lifted stays above it.
      floor: picking ? area.height * (1 - DETENT_SHARE.tall) : undefined,
      own,
      rtl: getComputedStyle(layer).direction === "rtl",
    });
  });

  // Once placed, the copy rises from the bubble a frame later, so its
  // transition starts from where the bubble is.
  $effect(() => {
    if (!open || layout === undefined || risen) return;
    const frame = requestAnimationFrame(() => (risen = true));
    return () => cancelAnimationFrame(frame);
  });

  // -- the actions --------------------------------------------------------------

  let menu = $state<HTMLElement>();
  let activeItem = $state(0);

  function menuButtons(): HTMLButtonElement[] {
    return Array.from(menu?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
  }

  function menuKey(event: KeyboardEvent): void {
    const count = items.length;
    let next: number;
    if (event.key === "ArrowDown") next = activeItem + 1;
    else if (event.key === "ArrowUp") next = activeItem - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else return;
    event.preventDefault();
    activeItem = (next + count) % count;
    menuButtons()[activeItem]?.focus();
  }

  function choose(item: MenuItem): void {
    if (item.disabled === true) return;
    close();
    onSelect?.(item.id);
  }

  function react(emoji: string): void {
    close();
    onReact?.(emoji);
  }

  async function more(): Promise<void> {
    picking = true;
    await tick();
  }

  $effect(() => {
    if (!open) picking = false;
  });
</script>

<Overlay {open} modal onEscape={close}>
  {#snippet content(state)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="focus"
      bind:this={stage}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-overlay-panel
      data-look={look.value}
      data-state={state.closing ? "closing" : "open"}
      data-placed={(layout !== undefined && from !== undefined) || undefined}
      data-risen={risen || undefined}
      tabindex="-1"
    >
      <!-- A tap outside closes it. Escape is the keyboard way. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="backdrop" onclick={close}></div>
      <div class="safe" bind:this={safeBox} aria-hidden="true"></div>
      <div
        class="lifted"
        bind:this={copyHost}
        aria-hidden="true"
        style:--from-x={pixels(from?.x ?? 0)}
        style:--from-y={pixels(from?.y ?? 0)}
        style:--to-y={pixels(layout?.bubble.y ?? from?.y ?? 0)}
        style:--clip={layout === undefined ? undefined : pixels(layout.bubble.height)}
        style:--copy-width={pixels(from?.width ?? 0)}
        style:--copy-bg={copyLook?.background}
        style:--copy-fg={copyLook?.color}
        style:--copy-radius={copyLook?.radius}
        style:--copy-border={copyLook?.border}
        data-clipped={(layout !== undefined && from !== undefined && layout.bubble.height < from.height) || undefined}
      ></div>
      {#if onReact !== undefined}
        <div
          class="pill"
          bind:offsetHeight={pillHeight}
          bind:offsetWidth={pillWidth}
          style:--x={pixels(layout?.pill?.x ?? 0)}
          style:--y={pixels(layout?.pill?.y ?? 0)}
          style:--pill-origin={own ? "100% 100%" : "0% 100%"}
        >
          <ReactionPill
            emoji={reactions}
            {selected}
            onPick={react}
            onMore={() => void more()}
            initialFocus
          />
        </div>
      {/if}
      {#if items.length > 0 && !picking}
        <!-- The menu pattern handles keys on the menu. -->
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div
          class="menu"
          bind:this={menu}
          bind:offsetHeight={menuHeight}
          bind:offsetWidth={menuWidth}
          role="menu"
          aria-label={messages.resolve({ key: "feed.message.actionsLabel" })}
          style:--x={pixels(layout?.menu?.x ?? 0)}
          style:--y={pixels(layout?.menu?.y ?? 0)}
          data-own={own || undefined}
          onkeydown={menuKey}
        >
          {#each items as item, index (item.id)}
            <button
              type="button"
              class="item"
              role="menuitem"
              data-destructive={item.destructive === true || undefined}
              data-initial-focus={(onReact === undefined && index === 0) || undefined}
              aria-disabled={item.disabled === true ? "true" : undefined}
              tabindex={activeItem === index ? 0 : -1}
              onfocus={() => (activeItem = index)}
              onclick={() => choose(item)}
            >
              <Text msg={item.label} role="body" tone="inherit" />
              {#if item.icon !== undefined}
                <span class="icon"><Icon name={item.icon} size="md" /></span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/snippet}
</Overlay>

{#if onReact !== undefined}
  <Sheet
    bind:open={picking}
    title={{ key: "feed.reaction.pickerTitle" }}
    size="large"
    detents={["tall", "large"]}
    onDismiss={close}
  >
    <EmojiPicker {selected} onPick={react} layout="sheet" />
  </Sheet>
{/if}

<style>
  .focus {
    position: absolute;
    inset: 0;
    outline: none;
    pointer-events: auto;
  }

  .backdrop {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--wp-sys-surface-overlay) 70%, transparent);
    -webkit-backdrop-filter: blur(14px) saturate(1.2);
    backdrop-filter: blur(14px) saturate(1.2);
    animation: fade-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .focus[data-state="closing"] .backdrop {
    animation: fade-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  /* The safe area, measured to keep everything inside it. */
  .safe {
    position: absolute;
    inset-block: var(--wp-inset-top, env(safe-area-inset-top, 0px))
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    inset-inline: var(--wp-inset-start, env(safe-area-inset-left, 0px))
      var(--wp-inset-end, env(safe-area-inset-right, 0px));
    pointer-events: none;
    visibility: hidden;
  }

  .lifted,
  .pill,
  .menu {
    position: absolute;
    inset-block-start: 0;
    left: 0;
  }

  .focus:not([data-placed]) .lifted,
  .focus:not([data-placed]) .pill,
  .focus:not([data-placed]) .menu {
    opacity: 0;
  }

  /* The copy rises from where the bubble was to where it fits, a little
     larger, with a shadow under it. */
  /* Transitions, not keyframes: each move starts from where the copy is, and
     no keyframe has to resolve the measured places. Closing returns it to the
     bubble it came from. */
  .lifted {
    translate: var(--from-x) var(--from-y);
    scale: 1;
    transform-origin: 50% 50%;
    border-radius: var(--wp-radius-xl);
    box-shadow: none;
    pointer-events: none;
  }

  .focus[data-risen] .lifted {
    transition:
      translate var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized),
      scale var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized),
      box-shadow var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
    translate: var(--from-x) var(--to-y);
    scale: 1.02;
    box-shadow: var(--wp-elevation-3-shadow);
  }

  /* The copy: as wide as the bubble, in the bubble's colours and corners. */
  .focus .lifted > :global(*) {
    --bubble-bg: var(--copy-bg);
    --bubble-fg: var(--copy-fg);
    box-sizing: border-box;
    inline-size: var(--copy-width);
    max-inline-size: none;
    margin: 0;
    border: var(--copy-border);
    border-radius: var(--copy-radius);
    background: var(--copy-bg);
    color: var(--copy-fg);
    visibility: visible;
  }

  .lifted[data-clipped] {
    max-block-size: var(--clip);
    overflow: hidden;
    mask-image: linear-gradient(to bottom, black calc(100% - 3rem), transparent);
  }

  .focus[data-state="closing"][data-risen] .lifted {
    translate: var(--from-x) var(--from-y);
    scale: 1;
    box-shadow: none;
    transition-duration: var(--wp-motion-duration-fast);
    transition-timing-function: var(--wp-motion-easing-exit);
  }

  /* Placed without a move: a transition from before it was measured would
     slide it in from the corner. Once risen it moves smoothly (up above the
     picker sheet, for one). */
  .pill {
    translate: var(--x) var(--y);
  }

  .focus[data-risen] .pill {
    transition: translate var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
  }

  .focus[data-state="closing"] .pill,
  .focus[data-state="closing"] .menu {
    animation: fade-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  .menu {
    translate: var(--x) var(--y);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-inline-size: 15rem;
    max-inline-size: min(18rem, calc(100% - var(--wp-space-800)));
    padding-block: var(--wp-space-100);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-3-shadow);
    transform-origin: 0 0;
    animation: menu-in var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
  }

  .menu[data-own] {
    transform-origin: 100% 0;
  }

  .focus[data-look="ios"] .menu {
    border-radius: var(--wp-radius-xl);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 82%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(1.6);
    backdrop-filter: blur(24px) saturate(1.6);
  }

  .focus[data-look="android"] .menu {
    box-shadow: var(--wp-elevation-2-shadow);
  }

  :global([data-theme="sunlight"]) .menu {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-400);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  /* iOS draws a hairline between actions; Android and the web do not. */
  .focus[data-look="ios"] .item + .item {
    border-block-start: 0.5px solid var(--wp-sys-border-subtle);
  }

  /* Android puts the icon first, as Material menus do. */
  .focus[data-look="android"] .item {
    flex-direction: row-reverse;
    justify-content: flex-end;
    padding-inline: var(--wp-space-300) var(--wp-space-500);
  }

  .item:active {
    background: color-mix(in srgb, currentColor 10%, transparent);
  }

  .item:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  .item[data-destructive] {
    color: var(--wp-sys-status-danger-fg);
  }

  .item[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
  }

  .icon {
    display: inline-flex;
    flex: none;
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }

  @keyframes fade-out {
    to {
      opacity: 0;
    }
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      scale: 0.85;
    }
  }
</style>
