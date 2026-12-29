<!--
  A full-screen viewer for photos and videos (04 §5.3): answers, evidence and
  chat media. Pinch, wheel, double press and the zoom buttons zoom a picture
  and a drag pans it. The arrows and the previous and next buttons move
  between items. Every control also works from the keyboard: arrows move,
  plus and minus zoom, Escape closes.

  What it shows is only what the caller hands it:
  - It draws no metadata: no file name, size, time or place. An item has no
    field for them, and the picture carries no tooltip or download name.
  - An item marked `withheld` is not drawn at all. The viewer shows a
    placeholder, never its address, alt text or caption, and offers no share
    or save for it. The caller decides what is withheld (role and reveal
    rules, 03 §2.8) and does not send the rest.
  - Share and save report the item `id`. The caller resolves the file, so the
    viewer never hands out an address.

  Videos use the platform player, with its own controls and no download item.

  Layout: the picture and its caption fill the screen on black. The close
  button and the position sit in a bar under the status bar, previous and next
  float over the edges of the picture, and zoom, share and save are one row
  above the home indicator, which never wraps. The bars keep to the safe area.
-->
<script lang="ts">
  import { tick } from "svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { sessionRef } from "../context/session-messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import type { MediaItem } from "./media.ts";
  import {
    clampScale,
    distance,
    FIT,
    midpoint,
    pan,
    type Point,
    stepScale,
    zoomAt,
    type ZoomView,
  } from "./zoom.ts";

  interface Props {
    open?: boolean;
    items: readonly MediaItem[];
    /** The item shown. */
    index?: number;
    onShare?: ((id: string) => void) | undefined;
    onSave?: ((id: string) => void) | undefined;
    onClose?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    items,
    index = $bindable(0),
    onShare,
    onSave,
    onClose,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const item = $derived(items[Math.min(Math.max(index, 0), items.length - 1)]);
  const shown = $derived(item !== undefined && item.withheld !== true);
  const zoomable = $derived(shown && item?.kind === "image");

  let view = $state<ZoomView>(FIT);
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  const stage = $derived({ width: stageWidth, height: stageHeight });

  let panel = $state<HTMLElement>();

  // A control that turns disabled while it has focus (Zoom in at the largest
  // scale, Next on the last item) drops focus to the page. Keep it in the
  // viewer, so the keys still work.
  $effect(() => {
    void view.scale;
    void index;
    void tick().then(() => {
      const active = document.activeElement;
      const lost = active === document.body ||
        (active instanceof HTMLButtonElement && active.disabled);
      if (panel !== undefined && lost) panel.focus();
    });
  });

  // A new item starts fitted.
  $effect(() => {
    void item?.id;
    view = FIT;
  });

  function close(): void {
    open = false;
    onClose?.();
  }

  function go(step: number): void {
    const next = index + step;
    if (next >= 0 && next < items.length) index = next;
  }

  function zoomTo(direction: "in" | "out"): void {
    view = zoomAt(view, stepScale(view, direction) / view.scale, { x: 0, y: 0 }, stage);
  }

  // Pointers on the stage: one pans, two pinch.
  const pointers = new Map<number, Point>();
  let pinchStart: { distance: number; scale: number } | undefined;

  function centred(event: PointerEvent, element: HTMLElement): Point {
    const box = element.getBoundingClientRect();
    return {
      x: event.clientX - box.left - box.width / 2,
      y: event.clientY - box.top - box.height / 2,
    };
  }

  function down(event: PointerEvent): void {
    if (!zoomable) return;
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (a !== undefined && b !== undefined) {
        pinchStart = { distance: distance(a, b), scale: view.scale };
      }
    }
  }

  function move(event: PointerEvent): void {
    const previous = pointers.get(event.pointerId);
    if (!zoomable || previous === undefined) return;
    const current = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, current);
    if (pointers.size === 2 && pinchStart !== undefined) {
      const [a, b] = [...pointers.values()];
      if (a === undefined || b === undefined || pinchStart.distance === 0) return;
      const element = event.currentTarget as HTMLElement;
      const box = element.getBoundingClientRect();
      const middle = midpoint(a, b);
      const focus = {
        x: middle.x - box.left - box.width / 2,
        y: middle.y - box.top - box.height / 2,
      };
      const target = clampScale(pinchStart.scale * (distance(a, b) / pinchStart.distance));
      view = zoomAt(view, target / view.scale, focus, stage);
    } else if (pointers.size === 1 && view.scale > 1) {
      view = pan(view, current.x - previous.x, current.y - previous.y, stage);
    }
  }

  function up(event: PointerEvent): void {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = undefined;
  }

  function wheel(event: WheelEvent): void {
    if (!zoomable) return;
    event.preventDefault();
    const focus = centred(event as unknown as PointerEvent, event.currentTarget as HTMLElement);
    view = zoomAt(view, event.deltaY < 0 ? 1.25 : 0.8, focus, stage);
  }

  function doubleClick(event: MouseEvent): void {
    if (!zoomable) return;
    const focus = centred(event as unknown as PointerEvent, event.currentTarget as HTMLElement);
    view = view.scale > 1 ? FIT : zoomAt(view, 2, focus, stage);
  }

  function keydown(event: KeyboardEvent): void {
    const forward = theme.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = theme.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) go(1);
    else if (event.key === backward) go(-1);
    else if (zoomable && (event.key === "+" || event.key === "=")) zoomTo("in");
    else if (zoomable && (event.key === "-" || event.key === "_")) zoomTo("out");
    else return;
    event.preventDefault();
  }

  const label = $derived(messages.resolve(sessionRef("mediaViewer")));
</script>

<Overlay {open} modal onEscape={close}>
  {#snippet content(state)}
    <!-- Arrow and zoom keys are a shortcut for the buttons below. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      bind:this={panel}
      class="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-overlay-panel
      data-look={theme.look}
      data-state={state.closing ? "closing" : "open"}
      tabindex="-1"
      onkeydown={keydown}
    >
      <div class="bar">
        {#if items.length > 1}
          <Text
            msg={sessionRef("mediaPosition", { index: index + 1, total: items.length })}
            role="label"
            tone="inherit"
            numeric
          />
        {/if}
        <span class="end"><IconButton icon="ui.close" label={sessionRef("close")} onPress={close} /></span>
      </div>

      <div class="frame">
      <!-- A pointer surface for zoom and pan. The buttons do the same by keyboard. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="stage"
        bind:clientWidth={stageWidth}
        bind:clientHeight={stageHeight}
        data-zoomable={zoomable || undefined}
        data-zoomed={view.scale > 1 || undefined}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        onwheel={wheel}
        ondblclick={doubleClick}
      >
        {#if item === undefined}
          <!-- Nothing to show. -->
        {:else if item.withheld === true}
          <div class="withheld" data-withheld>
            <Icon name="ui.eyeOff" size="xl" />
            <Text msg={sessionRef("withheld")} role="body" tone="inherit" />
          </div>
        {:else if item.kind === "image" && item.src === "" && item.placeholder !== undefined}
          <!-- The file is on its way: the picture of the feed, blurred, so nothing blank comes between. -->
          <img
            class="media loading"
            data-loading
            src={item.placeholder}
            alt={messages.resolve(item.alt)}
            draggable="false"
            referrerpolicy="no-referrer"
          />
        {:else if item.kind === "image"}
          <img
            class="media"
            src={item.src}
            alt={messages.resolve(item.alt)}
            draggable="false"
            referrerpolicy="no-referrer"
            style:--wp-zoom-x="{view.x}px"
            style:--wp-zoom-y="{view.y}px"
            style:--wp-zoom-scale={view.scale}
          />
        {:else}
          <!-- Captions are the caller's: this is evidence the players recorded. The caption below says what it shows. -->
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            class="media"
            src={item.src}
            poster={item.poster}
            aria-label={messages.resolve(item.alt)}
            controls
            playsinline
            preload="metadata"
            controlslist="nodownload noremoteplayback"
            disablepictureinpicture
          ></video>
        {/if}
      </div>
      {#if items.length > 1}
        <!-- Over the picture, not in it, so a press on them is not a pan. -->
        <span class="nav start flip">
          <IconButton
            icon="ui.chevronRight"
            label={sessionRef("previous")}
            disabled={index <= 0}
            onPress={() => go(-1)}
          />
        </span>
        <span class="nav end">
          <IconButton
            icon="ui.chevronRight"
            label={sessionRef("next")}
            disabled={index >= items.length - 1}
            onPress={() => go(1)}
          />
        </span>
      {/if}
      </div>

      {#if shown && item?.caption !== undefined}
        <div class="caption"><Text msg={item.caption} role="callout" tone="inherit" as="p" /></div>
      {/if}

      <div class="controls">
        <span class="tools">
          {#if zoomable}
            <IconButton
              icon="ui.zoomOut"
              label={sessionRef("zoomOut")}
              disabled={view.scale <= 1}
              onPress={() => zoomTo("out")}
            />
            <IconButton
              icon="ui.zoomIn"
              label={sessionRef("zoomIn")}
              disabled={view.scale >= 4}
              onPress={() => zoomTo("in")}
            />
          {/if}
        </span>
        <span class="give">
          {#if shown && item !== undefined && onShare !== undefined}
            <Button label={sessionRef("share")} variant="ghost" onPress={() => onShare(item.id)} />
          {/if}
          {#if shown && item !== undefined && onSave !== undefined}
            <Button label={sessionRef("save")} variant="ghost" onPress={() => onSave(item.id)} />
          {/if}
        </span>
      </div>
    </div>
  {/snippet}
</Overlay>

<style>
  .viewer {
    --inset-top: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    --inset-bottom: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    --inset-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    --inset-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    /* Black in every theme: the picture is the content. */
    background: var(--wp-ref-black);
    color: var(--wp-ref-white);
    outline: none;
    pointer-events: auto;
    animation: viewer-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
    --wp-button-fg: currentColor;
    --wp-pressable-fg: currentColor;
  }

  .viewer[data-state="closing"] {
    animation: viewer-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  /* The bar sits under the status bar: the close button's box starts at the
     inset, and the position lines up with the picture's edge. */
  .bar {
    display: flex;
    align-items: center;
    padding-block: calc(var(--inset-top) + var(--wp-space-100)) var(--wp-space-100);
    padding-inline: max(var(--wp-space-400), var(--inset-start)) max(var(--wp-space-200), var(--inset-end));
  }

  .end {
    margin-inline-start: auto;
  }

  /* iOS centres the title of a viewer, as Photos does: the position sits in
     the middle of the bar, the close button stays at the end. */
  .viewer[data-look="ios"] .bar {
    position: relative;
    justify-content: center;
  }

  .viewer[data-look="ios"] .bar > :global(.text) {
    position: absolute;
    inset-inline: 0;
    text-align: center;
    pointer-events: none;
  }

  .viewer :global(.wp-icon-button),
  .viewer :global(.wp-button[data-variant="ghost"]) {
    --wp-button-fg: currentColor;
  }

  .frame {
    position: relative;
    display: flex;
    flex: 1;
    min-block-size: 0;
  }

  .stage {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    min-block-size: 0;
    overflow: hidden;
    touch-action: none;
  }

  .stage[data-zoomed] {
    cursor: grab;
  }

  .media {
    max-inline-size: 100%;
    max-block-size: 100%;
    object-fit: contain;
    user-select: none;
    -webkit-user-drag: none;
    transform-origin: center;
    transform: translate(var(--wp-zoom-x, 0), var(--wp-zoom-y, 0)) scale(var(--wp-zoom-scale, 1));
  }

  /* The feed's picture, while the large one loads. It is small, so it is
     drawn as large as the stage and softened. */
  .media.loading {
    inline-size: 100%;
    block-size: 100%;
    filter: blur(0.5rem);
  }

  video.media {
    inline-size: 100%;
    block-size: 100%;
  }

  .withheld {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    opacity: 0.8;
  }

  /* Previous and next: a dark disc over the edge of the picture, so they
     read on any picture and sit out of the way of the bars. */
  .nav {
    position: absolute;
    inset-block-start: 50%;
    translate: 0 -50%;
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-ref-black) 55%, transparent);
  }

  .nav.start {
    inset-inline-start: max(var(--wp-space-200), var(--inset-start));
  }

  .nav.end {
    inset-inline-end: max(var(--wp-space-200), var(--inset-end));
  }

  .flip {
    transform: scaleX(-1);
  }

  .caption {
    padding: var(--wp-space-200) max(var(--wp-space-400), var(--inset-start));
    text-align: center;
  }

  /* One row: zoom at the start, share and save at the end. */
  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    padding-block: var(--wp-space-100) calc(var(--inset-bottom) + var(--wp-space-100));
    padding-inline: max(var(--wp-space-200), var(--inset-start)) max(var(--wp-space-200), var(--inset-end));
  }

  .tools,
  .give {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .give {
    margin-inline-start: auto;
  }

  @keyframes viewer-in {
    from {
      opacity: 0;
    }
  }

  @keyframes viewer-out {
    to {
      opacity: 0;
    }
  }
</style>
