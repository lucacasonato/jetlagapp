<!--
  One device frame: its own look, theme, role, density, language and
  direction, with the providers every component reads (04 §3.4, §5.1).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    Announcer,
    type Direction,
    GameContextProvider,
    setHapticsContext,
    type Look,
    ThemeProvider,
    UiMessagesProvider,
  } from "@jetlag/ui";
  import type { TimeZoneId } from "@jetlag/time";
  import type {
    GalleryDensity,
    GalleryLocale,
    GalleryRole,
    GalleryTimeZone,
    GalleryUnits,
    Theme,
  } from "./globals.ts";
  import { TIME_ZONE_IDS, viewerRole } from "./globals.ts";
  import { recordingHaptics } from "./haptics.ts";
  import { catalogFor } from "./messages.ts";

  interface Props {
    look: Look;
    theme: Theme;
    role: GalleryRole;
    density: GalleryDensity;
    locale: GalleryLocale;
    dir: Direction;
    units: GalleryUnits;
    timeZone: GalleryTimeZone;
    /** Draw the device bezel (triptych). Off for the single full-size frame. */
    framed: boolean;
    children: Snippet;
  }

  const {
    look,
    theme,
    role,
    density,
    locale,
    dir,
    units,
    timeZone,
    framed,
    children,
  }: Props = $props();

  // Components ask for haptics; the tests read what they asked for.
  setHapticsContext(recordingHaptics);

  const catalog = $derived(catalogFor(locale));

  // Messages that fail to resolve show as {key}. The console says which.
  function onError(error: unknown): void {
    console.warn(error instanceof Error ? error.message : String(error));
  }
</script>

{#snippet screen()}
  <UiMessagesProvider {catalog} {onError}>
    <Announcer>
      <!-- A frame that scrolls has to be reachable with the keyboard (axe: scrollable-region-focusable). -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="screen" data-frame-screen tabindex="0">
        {@render children()}
      </div>
    </Announcer>
  </UiMessagesProvider>
{/snippet}

<figure class={["device", look, framed && "framed"]} data-frame={look}>
  {#if framed && look === "web"}
    <div class="browser-bar" aria-hidden="true">
      <span class="dot"></span><span class="dot"></span><span class="dot"></span>
      <span class="address"></span>
    </div>
  {/if}
  {#if framed && look !== "web"}
    <span class="cutout" aria-hidden="true"></span>
  {/if}
  <!-- A phone frame is the app in its native shell; the web frame is a browser tab. -->
  <ThemeProvider
    fill
    {theme}
    {role}
    {look}
    {density}
    {locale}
    {dir}
    installed={look !== "web"}
  >
    {#if units === "none"}
      {@render screen()}
    {:else}
      <GameContextProvider
        {units}
        timeZone={TIME_ZONE_IDS[timeZone] as TimeZoneId}
        size="M"
        expansion={false}
        mapVersion="v1"
        viewerRole={viewerRole(role)}
      >
        {@render screen()}
      </GameContextProvider>
    {/if}
  </ThemeProvider>
  <figcaption class="caption">{look}</figcaption>
</figure>

<style>
  .device {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    margin: 0;
    --wp-frame-inset-top: 0px;
    --wp-frame-inset-bottom: 0px;
  }

  /* The system bars of the phone looks: the status bar and the home
     indicator. They are the shell's safe-area insets (04 §3.5): the app
     root's overlays (dialogs, takeovers, toasts, the media viewer) keep out
     of them. */
  .device.ios {
    --wp-frame-inset-top: 54px;
    --wp-frame-inset-bottom: 34px;
  }

  .device.android {
    --wp-frame-inset-top: 36px;
    --wp-frame-inset-bottom: 24px;
  }

  .device {
    --wp-inset-top: var(--wp-frame-inset-top);
    --wp-inset-bottom: var(--wp-frame-inset-bottom);
  }

  .device.framed {
    box-sizing: content-box;
    border: 10px solid var(--wp-sys-surface-inverse);
    overflow: hidden;
  }

  .framed.ios {
    inline-size: 390px;
    block-size: 844px;
    border-radius: 56px;
  }

  .framed.android {
    inline-size: 412px;
    block-size: 915px;
    border-radius: 40px;
  }

  .framed.web {
    inline-size: 840px;
    block-size: 640px;
    border-radius: 14px;
  }

  .device:not(.framed) {
    flex: 1;
    min-block-size: 100%;
  }

  .cutout {
    position: absolute;
    inset-block-start: 10px;
    inset-inline: 0;
    margin-inline: auto;
    z-index: 1;
    background: var(--wp-sys-surface-inverse);
  }

  .ios .cutout {
    inline-size: 110px;
    block-size: 32px;
    border-radius: 16px;
  }

  .android .cutout {
    inline-size: 18px;
    block-size: 18px;
    border-radius: 50%;
  }

  .browser-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: var(--wp-sys-surface-sunken);
  }

  .dot {
    inline-size: 12px;
    block-size: 12px;
    border-radius: 50%;
    background: var(--wp-sys-text-tertiary);
  }

  .address {
    flex: 1;
    block-size: 24px;
    margin-inline-start: 16px;
    border-radius: 12px;
    background: var(--wp-sys-surface-raised);
  }

  /* Story content is laid out under the cutout by the padding below, not by
     the insets, so what a story draws in flow is as it always was. A story
     that needs the insets (a toast host) restores them from
     --wp-frame-inset-*. */
  .screen {
    --wp-inset-top: 0px;
    --wp-inset-bottom: 0px;
    flex: 1;
    overflow: auto;
    padding: var(--wp-space-400);
  }

  /* Leaves room for the camera cutout on the phone frames. */
  .framed.ios .screen,
  .framed.android .screen {
    padding-block-start: calc(var(--wp-space-400) + 40px);
  }

  .caption {
    position: absolute;
    inset-block-end: 4px;
    inset-inline-end: 8px;
    padding: 2px 8px;
    border-radius: 8px;
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    font: 12px/16px var(--wp-font-mono);
    pointer-events: none;
  }
</style>
