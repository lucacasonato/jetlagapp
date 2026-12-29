<!--
  An editor that hides parts of a photo before it is sent: a pixelate brush
  and a solid box, drawn with a finger or a mouse. It is a view: the marks
  are the caller's, and the caller burns them into the pixels it sends, so
  what the editor shows is what leaves the device. The picture stays on the
  device while it is edited.

  - Tools are toggle buttons: Pixelate, Box and Move. A drag paints with the
    pixelate brush or spans a box. Move pans a zoomed picture with one finger
    or the mouse.
  - Zoom: pinch with two fingers (which also pans and never draws), the wheel,
    the zoom buttons floating in the corner of the picture, and plus and
    minus. Zooming in places a box or a stroke more precisely: the brush
    keeps its width on screen.
  - Undo (in the bar, also Ctrl+Z or Cmd+Z) takes back the last mark; Reset,
    at the end of the tool row, all of them.
  - `reminder` is a one-line tip at the top with "More" for the full text and
    a dismiss button, announced once when it appears.
  - `confirm` adds a checkbox (the question's rule, for a photo answer). Send
    waits for it and says why with `confirm.hint`.
  - Send is the one primary action at the bottom: it sends what is on screen,
    marked or not. `onSkip` adds a quiet text button that sends the photo
    without its marks, shown only once there are marks. Cancel sits in the
    bar, and Escape cancels.

  Layout: a phone stacks the bar, the tip, the picture, the tools and the
  actions, and the picture takes all the height left. From 50rem wide the
  picture takes the start and a side column holds the tip, tools and actions.
  The bars keep to the safe area.

-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Checkbox from "../inputs/Checkbox.svelte";
  import type { TextContent } from "../msg.ts";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import {
    boxBetween,
    brushRadius,
    cellSize,
    clampRedactView,
    extend,
    fitOf,
    keepsBox,
    type Placement,
    REDACT_FIT,
    REDACT_MAX_SCALE,
    type RedactMark,
    type RedactPoint,
    type RedactTool,
    type RedactView,
    toPicture,
    zoomRedact,
  } from "./redact.ts";

  interface Props {
    open?: boolean;
    /** The picture, as an address on this device. */
    src: string;
    /** What the picture shows, for screen readers. */
    alt: TextContent;
    marks: readonly RedactMark[];
    tool?: RedactTool;
    /** A one-line tip; `body` is the full text behind "More". */
    reminder?: { readonly title: TextContent; readonly body?: TextContent | undefined } | undefined;
    confirm?: {
      readonly label: TextContent;
      readonly description?: TextContent | undefined;
      readonly checked: boolean;
      /** Said next to Send while the box is not ticked. */
      readonly hint?: TextContent | undefined;
    } | undefined;
    sendLabel: TextContent;
    skipLabel?: TextContent | undefined;
    /** The picture is being made or sent: the actions wait. */
    busy?: boolean;
    onTool: (tool: RedactTool) => void;
    onMark: (mark: RedactMark) => void;
    onUndo: () => void;
    onReset: () => void;
    onSend: () => void;
    onSkip?: (() => void) | undefined;
    onCancel: () => void;
    onDismissReminder?: (() => void) | undefined;
    onConfirm?: ((checked: boolean) => void) | undefined;
  }

  const {
    open = false,
    src,
    alt,
    marks,
    tool = "pixelate",
    reminder,
    confirm,
    sendLabel,
    skipLabel,
    busy = false,
    onTool,
    onMark,
    onUndo,
    onReset,
    onSend,
    onSkip,
    onCancel,
    onDismissReminder,
    onConfirm,
  }: Props = $props();

  const theme = getThemeContext();
  // The navigation gives way while it is open.
  const fullScreen = getFullScreenOverlays();
  $effect(() => {
    if (fullScreen === undefined || !open) return;
    return fullScreen.register();
  });
  const messages = getMessagesContext();
  const announcer = getAnnouncer();
  const ids = $props.id();
  const titleId = `${ids}-title`;

  const PREVIEW_SIDE = 1600;

  let canvas = $state<HTMLCanvasElement>();
  let picture = $state<HTMLImageElement>();
  let size = $state({ width: 0, height: 0 });
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  let view = $state<RedactView>(REDACT_FIT);
  let live = $state<RedactMark | undefined>(undefined);
  let failed = $state(false);
  let more = $state(false);

  const stage = $derived({ width: stageWidth, height: stageHeight });
  const placement = $derived<Placement>({ stage, image: size, ...view });
  const fit = $derived(fitOf(stage, size));
  const confirmed = $derived(confirm === undefined || confirm.checked);
  const ready = $derived(size.width > 0 && !failed);

  // The picture and a mosaic of it, made once per picture.
  let mosaic: HTMLCanvasElement | undefined;
  let mask: HTMLCanvasElement | undefined;

  // Loaded once per address: a change of any other prop keeps the picture.
  let loading: HTMLImageElement | undefined;
  let loadedSrc: string | undefined;
  $effect(() => {
    const address = src;
    if (!open || address === loadedSrc) return;
    loadedSrc = address;
    const image = new Image();
    loading = image;
    failed = false;
    size = { width: 0, height: 0 };
    view = REDACT_FIT;
    image.decoding = "async";
    image.onload = () => {
      if (loading !== image) return;
      const scale = Math.min(1, PREVIEW_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const cell = cellSize({ width, height });
      const small = document.createElement("canvas");
      small.width = Math.ceil(width / cell);
      small.height = Math.ceil(height / cell);
      small.getContext("2d")?.drawImage(image, 0, 0, small.width, small.height);
      const big = document.createElement("canvas");
      big.width = width;
      big.height = height;
      const g = big.getContext("2d");
      if (g !== null) {
        g.imageSmoothingEnabled = false;
        g.drawImage(small, 0, 0, small.width * cell, small.height * cell);
      }
      mosaic = big;
      mask = document.createElement("canvas");
      mask.width = width;
      mask.height = height;
      picture = image;
      size = { width, height };
    };
    image.onerror = () => {
      if (loading === image) failed = true;
    };
    image.src = address;
  });

  function paint(): void {
    const g = canvas?.getContext("2d");
    if (g == null || picture === undefined || mosaic === undefined || mask === undefined) return;
    const { width, height } = size;
    if (canvas!.width !== width) canvas!.width = width;
    if (canvas!.height !== height) canvas!.height = height;
    // Boxes are the token black, as the export burns them (`--wp-ref-black`).
    const black = getComputedStyle(canvas!).getPropertyValue("--wp-ref-black").trim();
    g.globalCompositeOperation = "source-over";
    g.drawImage(picture, 0, 0, width, height);
    const all = live === undefined ? marks : [...marks, live];
    const long = Math.max(width, height);
    const m = mask.getContext("2d");
    const strokes = all.filter((mark) => mark.kind === "pixelate");
    if (m !== null && strokes.length > 0) {
      m.globalCompositeOperation = "source-over";
      m.clearRect(0, 0, width, height);
      m.strokeStyle = black;
      m.fillStyle = black;
      m.lineCap = "round";
      m.lineJoin = "round";
      for (const stroke of strokes) {
        const r = stroke.radius * long;
        const [first, ...rest] = stroke.points;
        if (first === undefined) continue;
        m.beginPath();
        m.arc(first.x * width, first.y * height, r, 0, Math.PI * 2);
        m.fill();
        if (rest.length > 0) {
          m.lineWidth = r * 2;
          m.beginPath();
          m.moveTo(first.x * width, first.y * height);
          for (const p of rest) m.lineTo(p.x * width, p.y * height);
          m.stroke();
        }
      }
      m.globalCompositeOperation = "source-in";
      m.drawImage(mosaic, 0, 0);
      g.drawImage(mask, 0, 0);
    }
    g.fillStyle = black;
    for (const mark of all) {
      if (mark.kind !== "box") continue;
      g.fillRect(mark.x * width, mark.y * height, mark.width * width, mark.height * height);
    }
  }

  // Draws again when the marks or the stroke in progress change.
  let frame = 0;
  $effect(() => {
    void marks;
    void live;
    void size;
    void canvas;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  });

  // The reminder is read out once each time it appears.
  let shown = 0;
  $effect(() => {
    if (!open || reminder === undefined) return;
    shown += 1;
    announcer.announce(reminder.title, { once: `${ids}-${shown}` });
    if (reminder.body !== undefined) {
      announcer.announce(reminder.body, { once: `${ids}-${shown}-body` });
    }
  });

  // -- pointers ---------------------------------------------------------------

  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; scale: number; middle: { x: number; y: number } } | undefined;
  let anchor: RedactPoint | undefined;
  let panning = false;

  function local(event: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  const centred = (p: { x: number; y: number }) => ({
    x: p.x - stage.width / 2,
    y: p.y - stage.height / 2,
  });

  function down(event: PointerEvent): void {
    if (!ready || busy) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    const point = local(event);
    pointers.set(event.pointerId, point);
    if (pointers.size === 2) {
      // Two fingers zoom and pan. A mark just begun is dropped.
      live = undefined;
      anchor = undefined;
      panning = false;
      const [a, b] = [...pointers.values()];
      if (a !== undefined && b !== undefined) {
        pinch = {
          distance: Math.hypot(a.x - b.x, a.y - b.y),
          scale: view.scale,
          middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        };
      }
      return;
    }
    if (pointers.size > 2) return;
    if (tool === "move") {
      panning = true;
      return;
    }
    const at = toPicture(point, placement);
    if (tool === "box") {
      anchor = at;
      live = boxBetween(at, at);
    } else {
      live = { kind: "pixelate", points: [at], radius: brushRadius(placement) };
    }
  }

  function move(event: PointerEvent): void {
    const previous = pointers.get(event.pointerId);
    if (previous === undefined) return;
    const point = local(event);
    pointers.set(event.pointerId, point);
    if (pointers.size === 2 && pinch !== undefined) {
      const [a, b] = [...pointers.values()];
      if (a === undefined || b === undefined || pinch.distance === 0) return;
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const target = pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance);
      const zoomed = zoomRedact(view, target / view.scale, centred(middle), stage, size);
      view = clampRedactView(
        { ...zoomed, x: zoomed.x + middle.x - pinch.middle.x, y: zoomed.y + middle.y - pinch.middle.y },
        stage,
        size,
      );
      pinch = { ...pinch, middle };
      return;
    }
    if (pointers.size !== 1) return;
    if (panning) {
      view = clampRedactView(
        { ...view, x: view.x + point.x - previous.x, y: view.y + point.y - previous.y },
        stage,
        size,
      );
      return;
    }
    const at = toPicture(point, placement);
    if (live?.kind === "box" && anchor !== undefined) {
      live = boxBetween(anchor, at);
    } else if (live?.kind === "pixelate") {
      live = { ...live, points: extend(live.points, at, live.radius) };
    }
  }

  function up(event: PointerEvent): void {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size < 2) pinch = undefined;
    if (pointers.size > 0) return;
    panning = false;
    const done = live;
    live = undefined;
    anchor = undefined;
    if (event.type === "pointercancel" || done === undefined) return;
    if (done.kind === "box" && !keepsBox(done, placement)) return;
    onMark(done);
  }

  function wheel(event: WheelEvent): void {
    if (!ready) return;
    event.preventDefault();
    view = zoomRedact(view, event.deltaY < 0 ? 1.25 : 0.8, centred(local(event)), stage, size);
  }

  function zoom(direction: "in" | "out"): void {
    view = zoomRedact(view, direction === "in" ? 2 : 0.5, { x: 0, y: 0 }, stage, size);
  }

  function keydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea") != null) return;
    if ((event.key === "z" || event.key === "Z") && (event.ctrlKey || event.metaKey)) {
      if (marks.length > 0 && !busy) onUndo();
    } else if (event.key === "+" || event.key === "=") zoom("in");
    else if (event.key === "-" || event.key === "_") zoom("out");
    else return;
    event.preventDefault();
  }

  // The picture fits the stage and keeps its own shape.
  const shownWidth = $derived(size.width * fit);
  const shownHeight = $derived(size.height * fit);

  const TOOLS: readonly { id: RedactTool; icon: "ui.pixelate" | "ui.box" | "ui.pan"; key: string }[] = [
    { id: "pixelate", icon: "ui.pixelate", key: "common.redact.tool.pixelate" },
    { id: "box", icon: "ui.box", key: "common.redact.tool.box" },
    { id: "move", icon: "ui.pan", key: "common.redact.tool.move" },
  ];
</script>

<Overlay {open} modal transient={false} onEscape={() => { if (!busy) onCancel(); }}>
  {#snippet content(state)}
    <!-- Ctrl+Z and the zoom keys are shortcuts for the buttons below. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="redactor"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-overlay-panel
      data-look={theme.look}
      data-state={state.closing ? "closing" : "open"}
      data-testid="photo-redactor"
      data-marks={marks.length}
      data-ready={ready || undefined}
      tabindex="-1"
      onkeydown={keydown}
    >
      <div class="layout">
        <div class="bar">
          <span class="lead">
            {#if theme.look === "ios"}
              <Button label={{ key: "common.action.cancel" }} variant="ghost" disabled={busy} onPress={onCancel} />
            {:else}
              <IconButton icon="ui.close" label={{ key: "common.action.cancel" }} disabled={busy} onPress={onCancel} />
            {/if}
          </span>
          <span class="title" data-initial-focus tabindex="-1">
            <Text msg={{ key: "common.redact.title" }} role="headline" tone="inherit" as="h1" id={titleId} />
          </span>
          <span class="trail">
            <IconButton
              icon="ui.undo"
              label={{ key: "common.redact.undo" }}
              disabled={marks.length === 0 || busy}
              onPress={onUndo}
            />
          </span>
        </div>

        {#if reminder !== undefined}
          <div class="note" data-testid="redact-reminder" role="status" data-more={more || undefined}>
            <span class="note-icon"><Icon name="ui.info" size="sm" /></span>
            <div class="note-text">
              <Text msg={reminder.title} role="footnote" tone="inherit" as="p" />
              {#if more && reminder.body !== undefined}
                <Text msg={reminder.body} role="footnote" tone="secondary" as="p" />
              {/if}
            </div>
            {#if reminder.body !== undefined}
              <span class="note-more">
                <Button
                  label={{ key: more ? "common.redact.less" : "common.redact.more" }}
                  variant="ghost"
                  onPress={() => (more = !more)}
                />
              </span>
            {/if}
            {#if onDismissReminder !== undefined}
              <IconButton icon="ui.close" label={sessionRef("dismiss")} onPress={onDismissReminder} />
            {/if}
          </div>
        {/if}

        <!-- A pointer surface for drawing, zoom and pan. The buttons zoom by keyboard. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="stage"
          bind:clientWidth={stageWidth}
          bind:clientHeight={stageHeight}
          data-tool={tool}
          data-testid="redact-stage"
          onpointerdown={down}
          onpointermove={move}
          onpointerup={up}
          onpointercancel={up}
          onwheel={wheel}
        >
          {#if failed}
            <span class="failed">
              <Icon name="ui.warning" size="lg" />
              <Text msg={{ key: "common.redact.unreadable" }} role="callout" tone="secondary" />
            </span>
          {:else}
            <div
              class="picture"
              role="img"
              aria-label={messages.resolve(alt)}
              style:--redact-w="{shownWidth}px"
              style:--redact-h="{shownHeight}px"
              style:--redact-x="{view.x}px"
              style:--redact-y="{view.y}px"
              style:--redact-scale={view.scale}
            >
              <canvas bind:this={canvas} class="canvas" data-testid="redact-canvas"></canvas>
            </div>
          {/if}
          <!-- Over the picture, not in it, so a press on them does not draw. -->
          <span class="zoom" onpointerdown={(event) => event.stopPropagation()} role="none">
            <IconButton
              icon="ui.zoomOut"
              label={sessionRef("zoomOut")}
              disabled={view.scale <= 1 || !ready}
              onPress={() => zoom("out")}
            />
            <IconButton
              icon="ui.zoomIn"
              label={sessionRef("zoomIn")}
              disabled={view.scale >= REDACT_MAX_SCALE || !ready}
              onPress={() => zoom("in")}
            />
          </span>
        </div>

        <div class="panel">
          <div class="tools">
            <div class="toolset" role="group" aria-label={messages.resolve({ key: "common.redact.tools" })}>
              {#each TOOLS as entry (entry.id)}
                <span class="tool" data-selected={tool === entry.id || undefined}>
                  <Pressable
                    label={{ key: entry.key }}
                    pressed={tool === entry.id}
                    radius="md"
                    hitSlop="none"
                    disabled={busy}
                    onPress={() => onTool(entry.id)}
                  >
                    <span class="tool-face">
                      <Icon name={entry.icon} size="md" />
                      <span aria-hidden="true"><Text msg={{ key: entry.key }} role="caption" tone="inherit" /></span>
                    </span>
                  </Pressable>
                </span>
              {/each}
            </div>
            <Button
              label={{ key: "common.redact.reset" }}
              variant="ghost"
              disabled={marks.length === 0 || busy}
              onPress={onReset}
            />
          </div>

          {#if confirm !== undefined}
            <div class="confirm">
              <Checkbox
                label={confirm.label}
                description={confirm.description}
                checked={confirm.checked}
                disabled={busy}
                onChange={onConfirm}
              />
            </div>
          {/if}

          <div class="actions">
            {#if !confirmed && confirm?.hint !== undefined}
              <span class="hint" data-testid="redact-hint">
                <Text msg={confirm.hint} role="footnote" tone="secondary" as="p" />
              </span>
            {/if}
            <Button
              label={sendLabel}
              size="lg"
              fullWidth
              loading={busy}
              disabled={!ready || !confirmed}
              disabledReason={!confirmed ? confirm?.hint : undefined}
              onPress={onSend}
            />
            <!-- Sending the original is a quiet way out, and only once something is hidden. -->
            {#if onSkip !== undefined && skipLabel !== undefined && marks.length > 0}
              <Button
                label={skipLabel}
                variant="ghost"
                fullWidth
                disabled={busy || !confirmed}
                onPress={onSkip}
              />
            {/if}
          </div>
        </div>
      </div>
    </div>
  {/snippet}
</Overlay>

<style>
  .redactor {
    --inset-top: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    --inset-bottom: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    --inset-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    --inset-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    position: absolute;
    inset: 0;
    container-type: size;
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    outline: none;
    pointer-events: auto;
    animation: redactor-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .redactor[data-look="ios"] {
    animation-name: redactor-rise;
  }

  .redactor[data-state="closing"] {
    animation: redactor-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  /* A phone: the bar, the reminder, the picture, the tools and the actions,
     one under the other. */
  .layout {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    grid-template-areas: "bar" "note" "stage" "panel";
    block-size: 100%;
  }

  .bar {
    grid-area: bar;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: var(--wp-space-100);
    padding-block: calc(var(--inset-top) + var(--wp-space-050)) var(--wp-space-050);
    padding-inline: max(var(--wp-space-100), var(--inset-start)) max(var(--wp-space-100), var(--inset-end));
  }

  .lead,
  .trail {
    display: flex;
    align-items: center;
    min-inline-size: 0;
  }

  .trail {
    justify-content: flex-end;
  }

  .title {
    outline: none;
    text-align: center;
  }

  /* Android and the web put the title at the start, after the close button. */
  .redactor:not([data-look="ios"]) .bar {
    grid-template-columns: auto 1fr auto;
  }

  .redactor:not([data-look="ios"]) .title {
    text-align: start;
    padding-inline-start: var(--wp-space-100);
  }

  .note {
    grid-area: note;
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    margin-block: 0 var(--wp-space-200);
    margin-inline: max(var(--wp-space-400), var(--inset-start)) max(var(--wp-space-400), var(--inset-end));
    padding-inline-start: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-text-primary);
  }

  .stage {
    grid-area: stage;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-block-size: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    background: var(--wp-sys-surface-sunken);
    cursor: crosshair;
  }

  .stage[data-tool="move"] {
    cursor: grab;
  }

  .picture {
    display: block;
    flex: none;
    inline-size: var(--redact-w, 0);
    block-size: var(--redact-h, 0);

    transform-origin: center;
    transform: translate(var(--redact-x, 0), var(--redact-y, 0)) scale(var(--redact-scale, 1));
    box-shadow: 0 0 0 1px var(--wp-sys-border-subtle);
  }

  .canvas {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .failed {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-400);
    text-align: center;
  }

  .note-icon {
    display: flex;
    flex: none;
    color: var(--wp-sys-status-info-fg);
  }

  .note[data-more] {
    align-items: flex-start;
  }

  .note-text {
    display: grid;
    flex: 1;
    gap: var(--wp-space-050);
    min-inline-size: 0;
    padding-block: var(--wp-space-100);
  }

  .note-more {
    flex: none;
  }

  .hint {
    text-align: center;
  }

  .panel {
    grid-area: panel;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-200) calc(var(--inset-bottom) + var(--wp-space-300));
    padding-inline: max(var(--wp-space-400), var(--inset-start)) max(var(--wp-space-400), var(--inset-end));
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .toolset {
    display: flex;
    gap: var(--wp-space-100);
  }

  .tool-face {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-050);
    min-inline-size: calc(var(--wp-size-target-min) + var(--wp-space-400));
    min-block-size: calc(var(--wp-size-target-min) + var(--wp-space-200));
    padding-inline: var(--wp-space-100);
    box-sizing: border-box;
    border-radius: var(--wp-radius-md);
    color: var(--wp-sys-text-secondary);
  }

  .tool[data-selected] .tool-face {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  /* Zoom floats in the corner of the picture, on a disc that reads on any photo. */
  .zoom {
    position: absolute;
    inset-block-end: var(--wp-space-200);
    inset-inline-end: max(var(--wp-space-200), var(--inset-end));
    display: flex;
    align-items: center;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    box-shadow: 0 0 0 1px var(--wp-sys-border-subtle);
    cursor: default;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  /* Wide: the picture at the start, a column with the reminder, the tools and
     the actions at the end. */
  @container (min-width: 50rem) {
    .layout {
      grid-template-columns: minmax(0, 1fr) 24rem;
      grid-template-rows: auto auto minmax(0, 1fr);
      grid-template-areas: "bar bar" "stage note" "stage panel";
    }

    .bar {
      border-block-end: 1px solid var(--wp-sys-border-subtle);
    }

    .note {
      margin-block: var(--wp-space-400) 0;
      margin-inline: var(--wp-space-500) max(var(--wp-space-500), var(--inset-end));
    }

    .stage {
      border-inline-end: 1px solid var(--wp-sys-border-subtle);
    }

    .panel {
      padding-inline: var(--wp-space-500) max(var(--wp-space-500), var(--inset-end));
      padding-block-start: var(--wp-space-400);
      border-block-start: none;
    }

    .tools {
      flex-wrap: wrap;
    }

    .actions {
      margin-block-start: auto;
    }
  }

  @keyframes redactor-in {
    from {
      opacity: 0;
    }
  }

  @keyframes redactor-rise {
    from {
      transform: translateY(100%);
    }
  }

  @keyframes redactor-out {
    to {
      opacity: 0;
    }
  }
</style>
