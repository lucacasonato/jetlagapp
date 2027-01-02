<!--
  The map editor's frame (04 §5.7 `MapEditorShell`, 02 §1.2, 03 §2.9.10): a
  bar with the map's name, where the draft is (saved, saving, offline, a
  conflict, read-only), Undo and Redo and the screen's actions (Publish); the
  steps, each with a status (fine, warnings, errors) and a count of open
  review items; and the stage, the map with the current step's panel.

  The panel is a persistent sheet over the map: on a phone a bottom sheet
  that rests at its header, half or most of the height, with the map usable
  above it; from 52 rem of stage it is a side panel at the end that reserves
  its width, so the map reflows beside it and nothing is covered, and it can
  be hidden to a tab. The steps are a strip under the bar on a narrow editor
  and a column at the start from 72 rem.

  Ctrl or Cmd with Z is Undo, with Shift (or Ctrl with Y) Redo, anywhere in the
  editor but in a text field. A read-only draft (another session holds the
  lock) says so and offers to take over; a conflict offers to reload.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Badge from "../display/Badge.svelte";
  import Banner from "../feedback/Banner.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { useLook } from "../context/look.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import type { Detent } from "../overlays/detents.ts";
  import type { DraftSaveState, EditorStep, StepStatus } from "./map-editor.ts";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";

  interface Props {
    /** The map's name (user text). */
    title: TextContent;
    steps: readonly EditorStep[];
    current: string;
    saveState?: DraftSaveState;
    /** When the draft was last saved. */
    savedAt?: Temporal.Instant | undefined;
    canUndo?: boolean;
    canRedo?: boolean;
    /** The title of the panel. Default: the current step's label. */
    panelTitle?: TextContent | undefined;
    /** Where the panel rests on a phone (bindable). */
    detent?: Detent | undefined;
    /**
     * How much of the bottom of the map the phone sheet covers, in pixels
     * (bindable, 0 for the side panel). The screen pads the camera by it, so
     * what is selected is framed above the sheet.
     */
    coveredBottom?: number;
    /**
     * How the panel lays out (bindable): a `side` panel beside the map, or a
     * `bottom` sheet over it. Drawing lowers only a bottom sheet.
     */
    sheetLayout?: "side" | "bottom";
    onStep?: ((id: string) => void) | undefined;
    onUndo?: (() => void) | undefined;
    onRedo?: (() => void) | undefined;
    onBack?: (() => void) | undefined;
    /** Read-only: take the lock from the other session. */
    onTakeOver?: (() => void) | undefined;
    /** Conflict: load the draft again. */
    onReload?: (() => void) | undefined;
    /** Buttons at the end of the bar (Preview, Publish). */
    actions?: Snippet | undefined;
    /** The map, with its layers and controls. */
    canvas: Snippet;
    /** The current step's panel. */
    panel: Snippet;
  }

  let {
    title,
    steps,
    current,
    saveState = "saved",
    savedAt,
    canUndo = false,
    canRedo = false,
    panelTitle,
    detent = $bindable(),
    coveredBottom = $bindable(0),
    sheetLayout = $bindable("bottom"),
    onStep,
    onUndo,
    onRedo,
    onBack,
    onTakeOver,
    onReload,
    actions,
    canvas,
    panel,
  }: Props = $props();

  const look = useLook();
  const messages = getMessagesContext();
  const noop = (): void => {};

  const step = $derived(steps.find((s) => s.id === current));
  const readOnly = $derived(saveState === "readOnly");

  const saveText = $derived.by((): TextContent => {
    switch (saveState) {
      case "saved":
        return savedAt === undefined
          ? { key: "maps.editor.save.saved" }
          : { key: "maps.editor.save.savedAt", params: { at: savedAt } };
      case "saving":
        return { key: "maps.editor.save.saving" };
      case "offline":
        return { key: "maps.editor.save.offline" };
      case "conflict":
        return { key: "maps.editor.save.conflict" };
      case "readOnly":
        return { key: "maps.editor.save.readOnly" };
    }
  });
  const saveIcon = $derived(
    saveState === "saving"
      ? "sync.syncing"
      : saveState === "offline"
      ? "sync.cloudOff"
      : saveState === "saved"
      ? "sync.cloud"
      : saveState === "readOnly"
      ? "ui.lock"
      : "ui.warning",
  );

  function statusIcon(status: StepStatus) {
    return status === "ok" ? "ui.success" : status === "warning" ? "ui.warning" : "ui.error";
  }

  let root = $state<HTMLDivElement>();
  let strip = $state<HTMLElement>();
  let stage = $state<HTMLElement>();
  /** The strip of steps runs on past an edge: that edge fades. */
  let fadeStart = $state(false);
  let fadeEnd = $state(false);

  $effect(() => {
    const nav = strip;
    if (nav === undefined) return;
    const update = () => {
      const start = Math.abs(nav.scrollLeft);
      fadeStart = start > 1;
      fadeEnd = start + nav.clientWidth < nav.scrollWidth - 1;
    };
    update();
    nav.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    return () => {
      nav.removeEventListener("scroll", update);
      observer.disconnect();
    };
  });

  // On a phone the editor is a full-screen page: the tab bar goes, so the
  // sheet reaches the bottom edge, and comes back when the editor closes.
  const fullScreen = getFullScreenOverlays();
  /** The sheet has been measured: its layout is known, not the default. */
  let laidOut = $state(false);
  $effect(() => {
    if (fullScreen === undefined || !laidOut || sheetLayout !== "bottom") return;
    return fullScreen.registerPage();
  });

  // What the bottom sheet covers of the stage.
  $effect(() => {
    const area = stage;
    if (area === undefined) return;
    const measure = () => {
      const sheet = area.querySelector<HTMLElement>("[data-overlay-panel]");
      if (sheet === null || sheet.dataset["layout"] !== "bottom") {
        if (sheet !== null) {
          sheetLayout = "side";
          laidOut = true;
        }
        coveredBottom = 0;
        return;
      }
      sheetLayout = "bottom";
      laidOut = true;
      const covered = area.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top;
      coveredBottom = Math.max(0, Math.round(covered));
    };
    // The sheet eases between detents and follows a drag: report where it
    // rests, not every frame on the way.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, 120);
    };
    measure();
    const observer = new ResizeObserver(settle);
    observer.observe(area);
    const sheet = area.querySelector("[data-overlay-panel]");
    if (sheet !== null) observer.observe(sheet);
    area.addEventListener("transitionend", settle);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      area.removeEventListener("transitionend", settle);
    };
  });

  // The strip of steps scrolls to the current one, without moving the page.
  $effect(() => {
    const nav = strip;
    const id = current;
    if (nav === undefined) return;
    const item = nav.querySelector<HTMLElement>(`[data-step="${CSS.escape(id)}"]`);
    if (item === null || nav.scrollWidth <= nav.clientWidth) return;
    const navBox = nav.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    if (box.left < navBox.left || box.right > navBox.right) {
      nav.scrollLeft += box.left - navBox.left - (navBox.width - box.width) / 2;
      fadeStart = Math.abs(nav.scrollLeft) > 1;
    }
  });

  $effect(() => {
    const target = root;
    if (target === undefined) return;
    const onKey = (event: KeyboardEvent): void => {
      const from = event.target;
      // A text field has its own undo; a checkbox or a button does not.
      if (
        from instanceof HTMLElement &&
        (from.isContentEditable || ["TEXTAREA", "SELECT"].includes(from.tagName) ||
          (from instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(from.type)))
      ) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const redo = (key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey);
      const undo = key === "z" && !event.shiftKey;
      if (redo && canRedo && !readOnly) {
        event.preventDefault();
        onRedo?.();
      } else if (undo && canUndo && !readOnly) {
        event.preventDefault();
        onUndo?.();
      }
    };
    target.addEventListener("keydown", onKey);
    return () => target.removeEventListener("keydown", onKey);
  });
</script>

<div class="shell" bind:this={root} data-look={look.value} data-map-editor data-save-state={saveState}>
  <header class="bar">
    {#if onBack !== undefined}
      <IconButton icon="nav.back" label={{ key: "maps.editor.back" }} onPress={onBack} />
    {/if}
    <div class="heading">
      <Text msg={title} role="headline" as="h1" maxLines={1} />
      <span class="save" data-save={saveState} role="status">
        <Icon name={saveIcon} size="sm" />
        <Text msg={saveText} role="caption" tone={saveState === "conflict" ? "danger" : "secondary"} maxLines={1} />
      </span>
    </div>
    <div class="history" role="group" aria-label={messages.resolve({ key: "maps.editor.history" })}>
      <IconButton
        icon="ui.undo"
        label={{ key: "maps.editor.undo" }}
        disabled={!canUndo || readOnly}
        onPress={onUndo ?? noop}
      />
      <IconButton
        icon="ui.redo"
        label={{ key: "maps.editor.redo" }}
        disabled={!canRedo || readOnly}
        onPress={onRedo ?? noop}
      />
    </div>
    {#if actions !== undefined}
      <div class="actions">{@render actions()}</div>
    {/if}
  </header>

  <div class="body">
    <nav
      class="steps"
      bind:this={strip}
      data-fade-start={fadeStart || undefined}
      data-fade-end={fadeEnd || undefined}
      aria-label={messages.resolve({ key: "maps.editor.steps" })}>
      <ol>
        {#each steps as s, i (s.id)}
          {const status = $derived(s.status ?? "none")}
          <li data-step={s.id} data-status={status}>
            <Pressable
              current={s.id === current ? "page" : undefined}
              radius={look.value === "web" ? "sm" : "md"}
              iosPress="highlight"
              onPress={() => onStep?.(s.id)}
            >
              <span class="step">
                <span class="number" aria-hidden="true">{i + 1}</span>
                <span class="label"><Text msg={s.label} role="label" tone="inherit" maxLines={1} /></span>
                {#if status !== "none"}
                  <span class="status" data-status={status}>
                    <Icon name={statusIcon(status)} size="sm" />
                    <VisuallyHidden><Text msg={{ key: `maps.editor.stepStatus.${status}` }} /></VisuallyHidden>
                  </span>
                {/if}
                {#if s.badge !== undefined && s.badge > 0}
                  <Badge count={s.badge} label={{ key: "maps.editor.toReview", params: { count: s.badge } }} />
                {/if}
              </span>
            </Pressable>
          </li>
        {/each}
      </ol>
    </nav>

    <div class="stage" bind:this={stage} data-editor-stage data-covered={coveredBottom}>
      {#if saveState === "readOnly" || saveState === "conflict"}
        <div class="notice">
          {#if saveState === "readOnly"}
            <Banner
              tone="warning"
              title={{ key: "maps.editor.lock.title" }}
              body={{ key: "maps.editor.lock.body" }}
              actions={onTakeOver === undefined ? [] : [{ label: { key: "maps.editor.lock.takeOver" }, onPress: onTakeOver }]}
            />
          {:else}
            <Banner
              tone="danger"
              title={{ key: "maps.editor.conflict.title" }}
              body={{ key: "maps.editor.conflict.body" }}
              actions={onReload === undefined ? [] : [{ label: { key: "maps.editor.conflict.reload" }, onPress: onReload }]}
            />
          {/if}
        </div>
      {/if}
      <div class="map" inert={readOnly || undefined}>{@render canvas()}</div>
      <Sheet
        open
        persistent
        detents={["peek", "medium", "full"]}
        title={panelTitle ?? step?.label ?? { key: "maps.editor.title" }}
        bind:detent
      >
        <div class="panel" inert={readOnly || undefined} data-editor-panel={current}>
          {@render panel()}
        </div>
      </Sheet>
    </div>
  </div>
</div>

<style>
  .shell {
    /* The bottom inset as the app gives it (the shell's, else the browser's). */
    --wp-editor-inset-bottom: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    container-type: inline-size;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-200) var(--wp-space-300);
    padding-block-start: calc(var(--wp-space-100) + var(--wp-inset-top, env(safe-area-inset-top, 0px)));
    border-block-end: 1px solid var(--wp-sys-border-default);
    background: var(--wp-sys-surface-raised);
  }

  .heading {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-inline-size: 0;
    padding-inline-start: var(--wp-space-100);
  }

  .save {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    color: var(--wp-sys-text-secondary);
  }

  .save[data-save="conflict"] {
    color: var(--wp-sys-status-danger-fg);
  }

  .history,
  .actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-block-size: 0;
  }

  /* The steps: a strip that scrolls sideways on a narrow editor. */
  .steps {
    flex: none;
    overflow-x: auto;
    border-block-end: 1px solid var(--wp-sys-border-default);
    background: var(--wp-sys-surface-raised);
    scrollbar-width: none;
  }

  /* Chips cut by an edge fade out, so the strip reads as one that scrolls. */
  .steps[data-fade-end] {
    mask-image: linear-gradient(to right, currentColor calc(100% - 2.5rem), transparent);
  }

  .steps[data-fade-start] {
    mask-image: linear-gradient(to right, transparent, currentColor 2.5rem);
  }

  .steps[data-fade-start][data-fade-end] {
    mask-image: linear-gradient(
      to right,
      transparent,
      currentColor 2.5rem,
      currentColor calc(100% - 2.5rem),
      transparent
    );
  }

  :global([dir="rtl"]) .steps[data-fade-start],
  :global([dir="rtl"]) .steps[data-fade-end] {
    mask-image: linear-gradient(to left, currentColor calc(100% - 2.5rem), transparent);
  }

  .steps ol {
    display: flex;
    gap: var(--wp-space-100);
    margin: 0;
    padding: var(--wp-space-100) var(--wp-space-200);
    list-style: none;
  }

  .steps li {
    display: flex;
    flex: none;
  }

  .steps li :global(.pressable) {
    --wp-pressable-fg: var(--wp-sys-text-secondary);
    flex: 1;
  }

  .steps li :global(.pressable[aria-current="page"]) {
    --wp-pressable-bg: var(--wp-sys-role-neutral-container);
    --wp-pressable-fg: var(--wp-sys-role-neutral-on-container);
    box-shadow: inset 0 0 0 1.5px var(--wp-sys-role-neutral-accent);
  }

  .step {
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
    box-sizing: border-box;
  }

  .number {
    display: inline-grid;
    flex: none;
    place-items: center;
    inline-size: 1.5rem;
    block-size: 1.5rem;
    border-radius: var(--wp-radius-pill);
    border: 1.5px solid currentColor;
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .label {
    min-inline-size: 0;
    white-space: nowrap;
  }

  .status {
    display: inline-flex;
    flex: none;
  }

  .status[data-status="ok"] {
    color: var(--wp-sys-status-success-fg);
  }

  .status[data-status="warning"] {
    color: var(--wp-sys-status-warning-fg);
  }

  .status[data-status="error"] {
    color: var(--wp-sys-status-danger-fg);
  }

  /* The map and the panel over it. The panel reserves its width on the stage
     as an end padding, so the map is in the flow, not stretched to the
     padding box. */
  .stage {
    /* The bar above took the top inset; the sheet must not pad for it again.
       The bottom inset is the page's own on a phone (the tab bar has gone,
       `registerPage`): the sheet's surface runs on to the bottom edge and
       pads for the home indicator once. */
    --wp-inset-top: 0px;
    --wp-inset-bottom: var(--wp-editor-inset-bottom);
    position: relative;
    display: flex;
    flex: 1 1 auto;
    min-block-size: 20rem;
    overflow: hidden;
  }

  .map {
    position: relative;
    flex: 1 1 auto;
    min-inline-size: 0;
    /* What floats on the map (its notes, its controls) stays under the
       sheet when the sheet is pulled up over it. */
    isolation: isolate;
  }

  .map > :global(.view) {
    position: absolute;
    inset: 0;
  }

  .notice {
    position: absolute;
    inset-block-start: var(--wp-space-200);
    inset-inline: var(--wp-space-200);
    z-index: 3;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  .notice :global(.banner) {
    max-inline-size: 30rem;
    pointer-events: auto;
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding-block-end: var(--wp-space-300);
  }

  /* A wide editor: the steps are a column at the start. */
  @container (min-width: 72rem) {
    .body {
      flex-direction: row;
    }

    .steps {
      mask-image: none;
      inline-size: 13rem;
      overflow-x: visible;
      overflow-y: auto;
      border-block-end: 0;
      border-inline-end: 1px solid var(--wp-sys-border-default);
    }

    .steps ol {
      flex-direction: column;
      padding: var(--wp-space-200);
    }

    .steps li :global(.pressable) {
      justify-content: flex-start;
    }

    .step {
      inline-size: 100%;
      text-align: start;
    }

    .label {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  .shell[data-look="web"] .steps li :global(.pressable[aria-current="page"]) {
    box-shadow: inset 3px 0 0 var(--wp-sys-role-neutral-accent);
  }

  :global([dir="rtl"]) .shell[data-look="web"] .steps li :global(.pressable[aria-current="page"]) {
    box-shadow: inset -3px 0 0 var(--wp-sys-role-neutral-accent);
  }
</style>
