<!--
  The location simulator's chip over the map: a test tool for local and
  staging builds, never drawn in production (the screen does not render it
  there). It says what the next click on the map does, and that the position
  is made up while it is.

  Alt/Option+L arms it ("Click the map to set your location"), and again it
  cancels. Shift+Alt/Option+L stops simulating. Escape cancels while armed.
  The keys are read here, on the window; the screen sends the click that
  follows (`MapView`'s `onTap` gives where on the ground) and keeps the
  position. A phone has no keyboard, so the chip also has buttons, and the
  Game tab can arm it.

  A view: it draws the mode it is given and reports what was asked.
-->
<script lang="ts">
  import Text from "../foundations/Text.svelte";
  import { useLook } from "../context/look.ts";
  import { type SimulatorMode, simulatorAction } from "./simulator.ts";

  interface Props {
    mode: SimulatorMode;
    onArm: () => void;
    onCancel: () => void;
    onStop: () => void;
    placement?: "overlay" | "inline";
  }

  const { mode, onArm, onCancel, onStop, placement = "overlay" }: Props = $props();

  const look = useLook();

  function editable(target: EventTarget | null): boolean {
    return target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const action = simulatorAction(event, mode);
    if (action === undefined) return;
    // A field keeps its keys; Escape is the only one that still reaches us.
    if (editable(event.target) && event.key !== "Escape") return;
    event.preventDefault();
    if (action === "arm") onArm();
    else if (action === "cancel") onCancel();
    else onStop();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div
  class="chips"
  data-location-simulator
  data-mode={mode}
  data-placement={placement}
  data-testid="location-simulator"
>
  <div class="live" role="status">
    {#if mode === "armed"}
      <div class="chip" data-chip="armed">
        <Text
          msg={{ key: look.value === "web" ? "maps.simulate.armed" : "maps.simulate.armedTouch" }}
          role="callout"
          tone="inherit"
        />
        <button type="button" class="action" onclick={onCancel}>
          <Text msg={{ key: "maps.simulate.cancel" }} role="callout" tone="inherit" />
        </button>
      </div>
    {:else if mode === "on"}
      <div class="chip" data-chip="on">
        <Text msg={{ key: "maps.simulate.on" }} role="callout" tone="inherit" />
        <button type="button" class="action" onclick={onStop}>
          <Text msg={{ key: "maps.simulate.stop" }} role="callout" tone="inherit" />
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  .chips {
    box-sizing: border-box;
    pointer-events: none;
  }

  .chips[data-placement="overlay"] {
    position: absolute;
    /* Above the credits and the status chip's row, between the control columns. */
    inset-block-end: calc(var(--wp-size-target-min) + var(--wp-space-300));
    inset-inline: calc(var(--wp-size-target-min) + var(--wp-space-200));
    z-index: 3;
    display: flex;
    justify-content: center;
  }

  .live {
    display: contents;
  }

  .chip {
    pointer-events: auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
    column-gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: 100%;
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-300) 0;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    text-align: center;
  }

  .chip[data-chip="on"] {
    padding-inline-end: 0;
  }

  /* The pill is small; the button's hit area reaches the minimum target. */
  .action {
    position: relative;
    flex: none;
    min-block-size: var(--wp-size-icon-md);
    padding-inline: var(--wp-space-300);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .action::after {
    content: "";
    position: absolute;
    inset-block: calc((var(--wp-size-icon-md) - var(--wp-size-target-min)) / 2);
    inset-inline: 0;
  }

  .action:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }
</style>
