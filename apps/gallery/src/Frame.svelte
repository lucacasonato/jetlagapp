<!--
  One device frame: its own look, theme, role, density, language and
  direction, plus the locale context for the story inside it.
  TODO(DS-03): the theme, look and messages providers replace the data
  attributes, the role variables and the locale context set here.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { setLocaleContext, type Direction } from "@jetlag/ui";
  import { translate } from "./demo-messages.ts";
  import type { Density, GalleryLocale, Look, Role, Theme } from "./globals.ts";

  interface Props {
    look: Look;
    theme: Theme;
    role: Role;
    density: Density;
    locale: GalleryLocale;
    dir: Direction;
    /** Draw the device bezel (triptych). Off for the single full-size frame. */
    framed: boolean;
    children: Snippet;
  }

  const { look, theme, role, density, locale, dir, framed, children }: Props =
    $props();

  setLocaleContext({
    get locale() {
      return locale;
    },
    get dir() {
      return dir;
    },
    t: (key) => translate(locale, key),
  });
</script>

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
  <div
    class="screen"
    data-look={look}
    data-theme={theme}
    data-role={role}
    data-density={density}
    lang={locale}
    {dir}
  >
    {@render children()}
  </div>
  <figcaption class="caption">{look}</figcaption>
</figure>

<style>
  .device {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: none;
    margin: 0;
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

  .screen {
    flex: 1;
    overflow: auto;
    padding: var(--wp-space-400);
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    --wp-accent: var(--wp-sys-role-neutral-accent);
    --wp-on-accent: var(--wp-sys-role-neutral-on-accent);
    --wp-accent-container: var(--wp-sys-role-neutral-container);
    --wp-on-accent-container: var(--wp-sys-role-neutral-on-container);
  }

  /* Leaves room for the camera cutout on the phone frames. */
  .framed.ios .screen,
  .framed.android .screen {
    padding-block-start: calc(var(--wp-space-400) + 40px);
  }

  .screen[data-role="hider"] {
    --wp-accent: var(--wp-sys-role-hider-accent);
    --wp-on-accent: var(--wp-sys-role-hider-on-accent);
    --wp-accent-container: var(--wp-sys-role-hider-container);
    --wp-on-accent-container: var(--wp-sys-role-hider-on-container);
  }

  .screen[data-role="seeker"] {
    --wp-accent: var(--wp-sys-role-seeker-accent);
    --wp-on-accent: var(--wp-sys-role-seeker-on-accent);
    --wp-accent-container: var(--wp-sys-role-seeker-container);
    --wp-on-accent-container: var(--wp-sys-role-seeker-on-container);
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
