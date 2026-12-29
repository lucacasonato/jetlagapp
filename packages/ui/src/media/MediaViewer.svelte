<!--
  A full-screen viewer for photos and videos (04 §5.3): answers, evidence and
  chat media. Pinch, wheel, double press and the zoom buttons zoom a picture
  and a drag pans it. Every control also works from the keyboard: arrows move
  between items, plus and minus zoom, Escape closes.

  Gestures (one finger, picture not zoomed; the first movement decides):
  - A vertical drag moves the picture with the finger and scales it a little
    while the backdrop fades and the bars hide. Let go far enough or fast enough and
    it closes, landing on its thumbnail when `origin` knows where that is
    (otherwise it fades), with a light haptic. Let go earlier and it springs
    back.
  - A horizontal drag pages: the pictures follow the finger, rubber-band past
    the first and last, and settle on the next or previous one. Each page
    plays a selection haptic and reports `onPage`.
  - Zoomed in, a drag pans instead, and a tap shows or hides the bars.
  With reduced motion the picture still follows the finger, but does not
  scale, and nothing animates on release.
  The decisions are plain functions in `dismiss.ts` and `pager.ts`.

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

  Layout: the picture fills the whole screen, under the status bar and the
  bars. At fit it is centred in the safe area, and the bars are translucent and
  float over it; zoomed it goes edge to edge under them. The close button and
  the position sit in the top bar. Under the picture are the page dots, the
  caption, and one row of share and save (and zoom, with a mouse: on a touch
  screen pinch and double tap do it). Previous and next float over the edges
  for a mouse too; a touch screen swipes.
-->
<script lang="ts">
  import { tick } from "svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { useHaptics } from "../context/haptics.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { reducedMotion } from "../internal/motion.ts";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import {
    AT_REST,
    type Axis,
    type DragLook,
    dragLook,
    fadeOut,
    flightTo,
    landing,
    lockAxis,
    type Rect,
    release,
    type Sample,
    speed,
  } from "./dismiss.ts";
  import type { MediaItem } from "./media.ts";
  import { dots, pageOffset, pageOutcome, pageRest, type Side } from "./pager.ts";
  import {
    type Box,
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
    /** The item shown changed, by swipe, button or key. */
    onPage?: ((index: number) => void) | undefined;
    /**
     * Where the thumbnail of an item is on screen, if it is. A picture that is
     * swiped away lands there, and fades out where it is when this is absent
     * or says nothing.
     */
    origin?: ((item: MediaItem, index: number) => Rect | undefined) | undefined;
  }

  let {
    open = $bindable(false),
    items,
    index = $bindable(0),
    onShare,
    onSave,
    onClose,
    onPage,
    origin,
  }: Props = $props();

  const theme = getThemeContext();
  // The navigation gives way while it is open.
  const fullScreen = getFullScreenOverlays();
  $effect(() => {
    if (fullScreen === undefined || !open) return;
    return fullScreen.register();
  });
  const messages = getMessagesContext();
  const haptics = useHaptics();

  const at = $derived(Math.min(Math.max(index, 0), Math.max(items.length - 1, 0)));
  const item = $derived(items[at]);
  const shown = $derived(item !== undefined && item.withheld !== true);
  const zoomable = $derived(shown && item?.kind === "image");

  /** Right to left puts the next picture on the left. */
  const dir = $derived(theme.dir === "rtl" ? -1 : 1);
  const hasLeft = $derived(dir === 1 ? at > 0 : at < items.length - 1);
  const hasRight = $derived(dir === 1 ? at < items.length - 1 : at > 0);

  // A mouse gets zoom and arrow buttons, a touch screen pinches, double taps
  // and swipes. Asked of the input, never of the user agent.
  const FINE = "(hover: hover) and (pointer: fine)";
  let fine = $state(typeof matchMedia !== "function" || matchMedia(FINE).matches);
  $effect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(FINE);
    const update = (): void => {
      fine = query.matches;
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });

  // The arrows and the zoom buttons are for a mouse on the web look. The phone
  // looks swipe and pinch.
  const desktop = $derived(fine && theme.look === "web");

  let view = $state<ZoomView>(FIT);
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  const stage = $derived({ width: stageWidth, height: stageHeight });
  let chromeHidden = $state(false);

  let panel = $state<HTMLElement>();
  /** The picture or video that is shown, not its neighbours. */
  function currentMedia(): HTMLElement | undefined {
    return panel?.querySelector<HTMLElement>(".slide[data-current] .media") ?? undefined;
  }

  /** The picture at fit, which is what pan limits are measured from. */
  function fitBox(): Box {
    const media = currentMedia();
    const width = media?.offsetWidth ?? 0;
    const height = media?.offsetHeight ?? 0;
    return width > 0 && height > 0 ? { width, height } : stage;
  }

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

  // The neighbours are fetched ahead, so a swipe lands on a picture that is
  // there. They are not in the page until a swipe starts.
  const preloaded: HTMLImageElement[] = [];
  $effect(() => {
    preloaded.length = 0;
    for (const step of [-1, 1]) {
      const next = items[at + step];
      const src = next === undefined || next.withheld === true
        ? undefined
        : next.kind === "image"
        ? next.src
        : next.poster;
      if (src === undefined || src === "") continue;
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      image.src = src;
      preloaded.push(image);
    }
  });

  // -- gesture state -------------------------------------------------------

  /** What the drag shows, or nothing at rest. */
  let look = $state<DragLook>();
  /** How far the pictures are paged from rest, in pixels. */
  let pageX = $state(0);
  /** The neighbours are in the page: a swipe has begun and not yet settled. */
  let pageOpen = $state(false);
  let claimed = $state<"dismiss" | "page">();
  let settle = $state<"fly" | "snap" | "restore">();
  /** The viewer is closing because it was swiped away. */
  let swiped = $state(false);
  let landingOn: Side = 0;

  // Reopening starts from rest.
  $effect(() => {
    if (!open) return;
    look = undefined;
    pageX = 0;
    pageOpen = false;
    claimed = undefined;
    settle = undefined;
    swiped = false;
    chromeHidden = false;
  });

  const slides = $derived(
    items.length === 0
      ? []
      : (pageOpen ? [-1, 0, 1] : [0])
        .map((offset) => ({ offset, here: offset === 0, it: items[at + offset] }))
        .filter((slide): slide is typeof slide & { it: MediaItem } => slide.it !== undefined),
  );

  const px = (value: number | undefined): string | undefined => value === undefined ? undefined : `${value}px`;

  const calm = (): boolean => reducedMotion(theme.motion);

  function close(): void {
    open = false;
    onClose?.();
  }

  function go(step: number): void {
    const next = at + step;
    if (next < 0 || next >= items.length) return;
    index = next;
    haptics.selection();
    onPage?.(next);
  }

  function zoomTo(direction: "in" | "out"): void {
    view = zoomAt(view, stepScale(view, direction) / view.scale, { x: 0, y: 0 }, stage, fitBox());
  }

  function reset(): void {
    look = undefined;
    pageX = 0;
    pageOpen = false;
    claimed = undefined;
    settle = undefined;
  }

  function cssMs(value: string): number {
    return Math.max(
      0,
      ...value.split(",").map((part) => {
        const number = parseFloat(part);
        return part.trim().endsWith("ms") ? number : number * 1000;
      }),
    );
  }

  /** Waits for the transition the new settle state starts, if it starts one. */
  async function settling(): Promise<void> {
    await tick();
    const moving = settle === "snap" || (settle === "restore" && claimed === "page")
      ? ".track"
      : ".drag";
    const target = panel?.querySelector(moving);
    if (!(target instanceof HTMLElement)) return endSettle();
    if (cssMs(getComputedStyle(target).transitionDuration) <= 0) endSettle();
  }

  function endSettle(): void {
    const kind = settle;
    if (kind === undefined) return;
    settle = undefined;
    if (kind === "fly") close();
    else if (kind === "snap") commit(landingOn);
    else reset();
  }

  function transitioned(event: TransitionEvent): void {
    if (settle === undefined || event.propertyName !== "transform") return;
    const target = event.target;
    if (target instanceof Element && target.matches(".track, .drag")) endSettle();
  }

  /** The pictures have settled on the neighbour at `side`: it is the item now. */
  function commit(side: Side): void {
    go(side * dir);
    reset();
  }

  function dismiss(): void {
    haptics.impact("light");
    swiped = true;
    const place = look ?? AT_REST;
    if (calm()) {
      close();
      return;
    }
    const media = currentMedia()?.getBoundingClientRect();
    const thumb = origin !== undefined && item !== undefined ? origin(item, at) : undefined;
    const target = media === undefined ? undefined : flightTo(
      media,
      place,
      thumb,
      { width: window.innerWidth, height: window.innerHeight },
    );
    look = target === undefined ? fadeOut(place) : landing(target);
    settle = "fly";
    void settling();
  }

  function springBack(): void {
    if (calm()) return reset();
    look = undefined;
    pageX = 0;
    settle = "restore";
    void settling();
  }

  function snap(side: Side): void {
    landingOn = side;
    if (calm()) return commit(side);
    pageX = pageRest(side, stageWidth);
    settle = "snap";
    void settling();
  }

  // -- pointers on the stage: one drags or pans, two pinch -------------------

  interface Session {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    axis: Axis;
    dx: number;
    dy: number;
    readonly xs: Sample[];
    readonly ys: Sample[];
  }

  const pointers = new Map<number, Point>();
  let pinchStart: { distance: number; scale: number } | undefined;
  let session: Session | undefined;
  /** A drag ends in a click on a mouse. It is not a tap. */
  let dragged = false;
  /** The bottom of a video is its controls: a drag there is the player's. */
  const PLAYER_CONTROLS = 72;

  function centred(event: PointerEvent, element: HTMLElement): Point {
    const box = element.getBoundingClientRect();
    return {
      x: event.clientX - box.left - box.width / 2,
      y: event.clientY - box.top - box.height / 2,
    };
  }

  function capture(event: PointerEvent): void {
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // The pointer is gone, or was never a real one.
    }
  }

  function down(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (settle === "fly" || settle === "snap") return;
    if (settle === "restore") reset();
    dragged = false;
    if (zoomable) capture(event);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      const target = event.target;
      const inControls = target instanceof HTMLVideoElement &&
        event.clientY > target.getBoundingClientRect().bottom - PLAYER_CONTROLS;
      session = view.scale > 1 || inControls ? undefined : {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        axis: "none",
        dx: 0,
        dy: 0,
        xs: [{ p: event.clientX, t: event.timeStamp }],
        ys: [{ p: event.clientY, t: event.timeStamp }],
      };
      return;
    }
    // A second finger is a pinch, not a swipe.
    if (claimed !== undefined) springBack();
    session = undefined;
    if (pointers.size === 2 && zoomable) {
      const [a, b] = [...pointers.values()];
      if (a !== undefined && b !== undefined) {
        pinchStart = { distance: distance(a, b), scale: view.scale };
      }
    }
  }

  function claim(kind: "dismiss" | "page", event: PointerEvent): void {
    claimed = kind;
    dragged = true;
    if (kind === "page") pageOpen = true;
    // A video's own controls get the press until it is a swipe.
    if (!zoomable) capture(event);
  }

  function drag(event: PointerEvent, point: Point): void {
    const s = session;
    if (s === undefined) return;
    s.dx = point.x - s.x;
    s.dy = point.y - s.y;
    if (s.axis === "none") {
      s.axis = lockAxis(s.dx, s.dy);
      if (s.axis === "vertical") claim("dismiss", event);
      // A single item has nothing to page to: leave the drag alone.
      else if (s.axis === "horizontal" && items.length > 1) claim("page", event);
    }
    if (claimed === "dismiss") {
      s.ys.push({ p: point.y, t: event.timeStamp });
      look = dragLook(s.dx, s.dy, stageHeight, calm());
    } else if (claimed === "page") {
      s.xs.push({ p: point.x, t: event.timeStamp });
      pageX = pageOffset(s.dx, stageWidth, hasLeft, hasRight);
    }
  }

  function move(event: PointerEvent): void {
    const previous = pointers.get(event.pointerId);
    if (previous === undefined) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, point);
    if (pointers.size === 2 && pinchStart !== undefined && zoomable) {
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
      view = zoomAt(view, target / view.scale, focus, stage, fitBox());
    } else if (pointers.size === 1) {
      if (session?.id === event.pointerId) drag(event, point);
      else if (zoomable && view.scale > 1) {
        view = pan(view, point.x - previous.x, point.y - previous.y, stage, fitBox());
      }
    }
  }

  function finish(event: PointerEvent, cancelled: boolean): void {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = undefined;
    const s = session;
    if (s === undefined || s.id !== event.pointerId) return;
    session = undefined;
    if (claimed === "dismiss") {
      const outcome = cancelled ? "restore" : release(s.dy, speed(s.ys), stageHeight);
      if (outcome === "dismiss") dismiss();
      else springBack();
    } else if (claimed === "page") {
      const side = cancelled ? 0 : pageOutcome(s.dx, speed(s.xs), stageWidth, hasLeft, hasRight);
      if (side === 0) springBack();
      else snap(side);
    }
  }

  const up = (event: PointerEvent): void => finish(event, false);
  const cancel = (event: PointerEvent): void => finish(event, true);

  /** A tap on the picture shows or hides the bars. */
  function tap(event: MouseEvent): void {
    if (dragged) {
      dragged = false;
      return;
    }
    if (event.target instanceof HTMLVideoElement) return;
    chromeHidden = !chromeHidden;
  }

  function wheel(event: WheelEvent): void {
    if (!zoomable) return;
    event.preventDefault();
    const focus = centred(event as unknown as PointerEvent, event.currentTarget as HTMLElement);
    view = zoomAt(view, event.deltaY < 0 ? 1.25 : 0.8, focus, stage, fitBox());
  }

  function doubleClick(event: MouseEvent): void {
    if (!zoomable) return;
    const focus = centred(event as unknown as PointerEvent, event.currentTarget as HTMLElement);
    view = view.scale > 1 ? FIT : zoomAt(view, 2, focus, stage, fitBox());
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
  const dotList = $derived(dots(at, items.length));
  const dotsLabel = $derived(
    messages.resolve(
      sessionRef(item?.kind === "video" ? "mediaVideo" : "mediaPhoto", {
        index: at + 1,
        total: items.length,
      }),
    ),
  );
</script>

<Overlay {open} modal transient={false} onEscape={close}>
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
      data-gesture={claimed}
      data-settle={settle}
      data-swiped={swiped || undefined}
      data-chrome={chromeHidden ? "hidden" : undefined}
      tabindex="-1"
      style:--wp-drag-x={px(look?.x)}
      style:--wp-drag-y={px(look?.y)}
      style:--wp-drag-scale={look?.scale}
      style:--wp-drag-media={look?.media}
      style:--wp-drag-backdrop={look?.backdrop}
      style:--wp-drag-chrome={look?.chrome}
      style:--wp-pager-x={pageX === 0 ? undefined : px(pageX)}
      onkeydown={keydown}
      ontransitionend={transitioned}
      ontransitioncancel={transitioned}
    >
      <div class="backdrop"></div>

      <!-- A pointer surface for swipe, zoom and pan. The buttons and keys do the same. -->
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <div
        class="stage"
        bind:clientWidth={stageWidth}
        bind:clientHeight={stageHeight}
        data-zoomable={zoomable || undefined}
        data-zoomed={view.scale > 1 || undefined}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={cancel}
        onwheel={wheel}
        ondblclick={doubleClick}
        onclick={tap}
      >
        <div class="track">
          {#each slides as slide (slide.it.id)}
              <div
                class="slide"
                style:--wp-slide={slide.offset * dir}
                data-current={slide.here || undefined}
                aria-hidden={slide.here ? undefined : "true"}
                inert={slide.here ? undefined : true}
              >
                <div class="drag">
                  {#if slide.it.withheld === true}
                    <div class="withheld" data-withheld>
                      <Icon name="ui.eyeOff" size="xl" />
                      <Text msg={sessionRef("withheld")} role="body" tone="inherit" />
                    </div>
                  {:else if slide.it.kind === "image" && slide.it.src === "" && slide.it.placeholder !== undefined}
                    <!-- The file is on its way: the picture of the feed, blurred, so nothing blank comes between. -->
                    <img
                      class="media loading"
                      data-loading
                      src={slide.it.placeholder}
                      alt={messages.resolve(slide.it.alt)}
                      draggable="false"
                      referrerpolicy="no-referrer"
                    />
                  {:else if slide.it.kind === "image"}
                    <img
                      class="media"
                      src={slide.it.src}
                      alt={messages.resolve(slide.it.alt)}
                      draggable="false"
                      referrerpolicy="no-referrer"
                      style:--wp-zoom-x={slide.here ? px(view.x) : undefined}
                      style:--wp-zoom-y={slide.here ? px(view.y) : undefined}
                      style:--wp-zoom-scale={slide.here ? view.scale : undefined}
                    />
                  {:else}
                    <!-- Captions are the caller's: this is evidence the players recorded. The caption below says what it shows. -->
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video
                      class="media"
                      src={slide.it.src}
                      poster={slide.it.poster}
                      aria-label={messages.resolve(slide.it.alt)}
                      controls
                      playsinline
                      preload={slide.here ? "metadata" : "none"}
                      controlslist="nodownload noremoteplayback"
                      disablepictureinpicture
                    ></video>
                  {/if}
                </div>
              </div>
          {/each}
        </div>
      </div>

      <div class="chrome top bar" inert={chromeHidden || undefined}>
        {#if items.length > 1}
          <Text
            msg={sessionRef("mediaPosition", { index: at + 1, total: items.length })}
            role="label"
            tone="inherit"
            numeric
          />
        {/if}
        <span class="end"><IconButton icon="ui.close" label={sessionRef("close")} onPress={close} /></span>
      </div>

      {#if items.length > 1 && desktop}
        <!-- Over the picture, not in it, so a press on them is not a pan. -->
        <span class="chrome nav start flip" inert={chromeHidden || undefined}>
          <IconButton
            icon="ui.chevronRight"
            label={sessionRef("previous")}
            disabled={at <= 0}
            onPress={() => go(-1)}
          />
        </span>
        <span class="chrome nav end" inert={chromeHidden || undefined}>
          <IconButton
            icon="ui.chevronRight"
            label={sessionRef("next")}
            disabled={at >= items.length - 1}
            onPress={() => go(1)}
          />
        </span>
      {/if}

      <div class="chrome bottom" inert={chromeHidden || undefined}>
        {#if items.length > 1}
          <div class="dots" role="group" aria-label={dotsLabel}>
            {#each dotList as dot (dot.index)}
              <span
                class="dot"
                data-active={dot.active || undefined}
                style:--wp-dot-scale={dot.scale}
                aria-hidden="true"
              ></span>
            {/each}
          </div>
        {/if}

        {#if shown && item?.caption !== undefined}
          <div class="caption"><Text msg={item.caption} role="callout" tone="inherit" as="p" /></div>
        {/if}

        <div class="controls">
          <span class="tools">
            {#if zoomable && desktop}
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
              {#if theme.look === "web"}
                <Button label={sessionRef("share")} variant="ghost" onPress={() => onShare(item.id)} />
              {:else}
                <IconButton icon="game.share" label={sessionRef("share")} onPress={() => onShare(item.id)} />
              {/if}
            {/if}
            {#if shown && item !== undefined && onSave !== undefined}
              {#if theme.look === "web"}
                <Button label={sessionRef("save")} variant="ghost" onPress={() => onSave(item.id)} />
              {:else}
                <IconButton icon="ui.download" label={sessionRef("save")} onPress={() => onSave(item.id)} />
              {/if}
            {/if}
          </span>
        </div>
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
    box-sizing: border-box;
    overflow: hidden;
    color: var(--wp-ref-white);
    outline: none;
    pointer-events: auto;
    /* Nothing under a finger scrolls the page or rubber-bands the webview. */
    touch-action: none;
    overscroll-behavior: none;
    animation: viewer-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
    --wp-button-fg: currentColor;
    --wp-pressable-fg: currentColor;
    --settle-time: var(--wp-motion-duration-base);
    --settle-ease: var(--wp-motion-easing-out);
  }

  .viewer[data-state="closing"] {
    animation: viewer-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  /* A swipe has already taken the picture away: nothing is left to fade. */
  .viewer[data-state="closing"][data-swiped] {
    animation: none;
  }

  /* Black in every theme: the picture is the content. It fades as it is dragged. */
  .backdrop {
    position: absolute;
    inset: 0;
    background: var(--wp-ref-black);
    opacity: var(--wp-drag-backdrop, 1);
  }

  /* The picture layer is the whole screen: zoomed, the picture is not cut to
     the box it fits in, and the bars float over it. */
  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
    touch-action: none;
  }

  .stage[data-zoomed] {
    cursor: grab;
  }

  .track {
    position: absolute;
    inset: 0;
    transform: translateX(var(--wp-pager-x, 0px));
  }

  /* A neighbour sits one stage width to the side. */
  .slide {
    position: absolute;
    inset: 0;
    translate: calc(var(--wp-slide, 0) * 100%) 0;
  }

  /* The box a picture fits in: clear of the safe area, the same above and
     below, so it is centred on the screen and zoom stays centred on it. The
     bars float over it. A swipe away moves, scales and fades it. */
  .drag {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    padding-block: max(var(--inset-top), var(--inset-bottom));
    padding-inline: max(var(--wp-space-200), var(--inset-start)) max(var(--wp-space-200), var(--inset-end));
    transform: translate(var(--wp-drag-x, 0px), var(--wp-drag-y, 0px)) scale(var(--wp-drag-scale, 1));
    opacity: var(--wp-drag-media, 1);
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

  /* The bars: translucent, over the picture, and out of the way when it is
     tapped or dragged. */
  .chrome {
    position: absolute;
    z-index: 2;
    opacity: calc(var(--wp-drag-chrome, 1) * var(--wp-chrome-shown, 1));
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-out);
  }

  .viewer[data-chrome="hidden"] {
    --wp-chrome-shown: 0;
  }

  .top,
  .bottom {
    inset-inline: 0;
    box-sizing: border-box;
    background: color-mix(in srgb, var(--wp-ref-black) 55%, transparent);
  }

  /* The bar sits under the status bar: the close button's box starts at the
     inset, and the position lines up with the picture's edge. */
  .bar {
    inset-block-start: 0;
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

  .bottom {
    inset-block-end: 0;
    display: flex;
    flex-direction: column;
  }

  /* Previous and next: a dark disc over the edge of the picture, so they
     read on any picture and sit out of the way of the bars. */
  .nav {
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

  /* Where the viewer is in the set. A long set shows five, the outer ones smaller. */
  .dots {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-150, var(--wp-space-100)) 0;
  }

  .dot {
    inline-size: 0.5rem;
    block-size: 0.5rem;
    border-radius: var(--wp-radius-pill);
    background: currentColor;
    opacity: 0.45;
    transform: scale(var(--wp-dot-scale, 1));
    transition: transform var(--wp-motion-duration-fast) var(--wp-motion-easing-out),
      opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-out);
  }

  .dot[data-active] {
    opacity: 1;
  }

  .caption {
    padding: var(--wp-space-200) max(var(--wp-space-400), var(--inset-start));
    text-align: center;
  }

  /* One row: zoom at the start (a mouse only), share and save at the end. */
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

  /* After a release the picture, the pages and the bars move to where they
     are going. The durations are the motion tokens, so reduced motion and a
     calm theme settle at once. */
  .viewer[data-settle] .track,
  .viewer[data-settle] .drag {
    transition: transform var(--settle-time) var(--settle-ease),
      opacity var(--settle-time) var(--wp-motion-easing-out);
  }

  .viewer[data-settle] .backdrop,
  .viewer[data-settle] .chrome {
    transition: opacity var(--settle-time) var(--wp-motion-easing-out);
  }

  /* A spring: it overshoots a little and settles. */
  .viewer[data-settle="restore"] {
    --settle-ease: cubic-bezier(0.34, 1.4, 0.64, 1);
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
