<!--
  Sets theme, role, look, density, motion, direction and locale for its
  subtree (04 §5.1). It writes the data attributes the token stylesheets key
  on (`data-theme`, `data-look`, `data-density`), and defines the role
  accent variables components colour themselves with:

    --wp-accent, --wp-on-accent, --wp-accent-container,
    --wp-on-accent-container, --wp-accent-solid, --wp-on-accent-solid

  It also starts the focus-ring policy: the ring shows for keyboard focus only.

  `installed` is for the native shells and the installed web app:
  interface text is not selectable and a long press shows no callout, as in a
  native app. Fields, editable text and anything marked `wp-selectable` (the
  `selectable` prop of Text) keep selection and the callout. In a browser tab
  everything stays selectable.

  Nest providers to override part of the tree. The tokens stylesheet
  (`@jetlag/tokens/tokens.css`) must be loaded once by the app.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { installFocusModality } from "../a11y/focus-modality.ts";
  import {
    type Density,
    type Direction,
    type Look,
    type MotionPreference,
    type Role,
    setThemeContext,
    type ThemeName,
  } from "../context/theme.ts";

  interface Props {
    theme?: ThemeName;
    role?: Role;
    look?: Look;
    density?: Density;
    motion?: MotionPreference;
    dir?: Direction;
    /** BCP 47 tag, for formatting and the `lang` attribute. */
    locale: string;
    /** Stretch to fill a flex container, as an app root or a frame does. */
    fill?: boolean;
    /** Runs as an app (native shell or installed web app), not in a tab. */
    installed?: boolean;
    children: Snippet;
  }

  const {
    theme = "system",
    role = "neutral",
    look = "web",
    density = "default",
    motion = "system",
    dir = "ltr",
    locale,
    fill = false,
    installed = false,
    children,
  }: Props = $props();

  // The focus ring follows how the person gives input (see focus-modality.ts).
  $effect(() => installFocusModality(document));

  setThemeContext({
    get theme() {
      return theme;
    },
    get role() {
      return role;
    },
    get look() {
      return look;
    },
    get density() {
      return density;
    },
    get motion() {
      return motion;
    },
    get dir() {
      return dir;
    },
    get locale() {
      return locale;
    },
  });
</script>

<div
  class={["wp-root", fill && "fill"]}
  data-theme={theme === "system" ? undefined : theme}
  data-role={role}
  data-look={look}
  data-density={density}
  data-motion={motion}
  data-installed={installed ? "" : undefined}
  lang={locale}
  {dir}
>
  {@render children()}
</div>

<style>
  .wp-root {
    /* Overlay layers (dialogs, sheets, toasts) are positioned inside it. */
    position: relative;
    display: flow-root;
    background-color: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    --wp-accent: var(--wp-sys-role-neutral-accent);
    --wp-on-accent: var(--wp-sys-role-neutral-on-accent);
    --wp-accent-container: var(--wp-sys-role-neutral-container);
    --wp-on-accent-container: var(--wp-sys-role-neutral-on-container);
    --wp-accent-solid: var(--wp-sys-role-neutral-solid);
    --wp-on-accent-solid: var(--wp-sys-role-neutral-on-solid);
  }

  /*
   * An app does not select its interface text, and a long press on text, an
   * image or a link shows no callout (Copy, Look Up, link preview). The rules
   * that give selection back have no specificity of their own, so a
   * component's own rule still wins.
   */
  .wp-root[data-installed] {
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  :global(
    :where(.wp-root[data-installed])
      :where(
        input,
        textarea,
        [contenteditable]:not([contenteditable="false"]),
        .wp-selectable
      )
  ) {
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
  }

  .wp-root.fill {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-block-size: 0;
  }

  .wp-root[data-role="hider"],
  :global([data-wp-layer][data-role="hider"]) {
    --wp-accent: var(--wp-sys-role-hider-accent);
    --wp-on-accent: var(--wp-sys-role-hider-on-accent);
    --wp-accent-container: var(--wp-sys-role-hider-container);
    --wp-on-accent-container: var(--wp-sys-role-hider-on-container);
    --wp-accent-solid: var(--wp-sys-role-hider-solid);
    --wp-on-accent-solid: var(--wp-sys-role-hider-on-solid);
  }

  .wp-root[data-role="seeker"],
  :global([data-wp-layer][data-role="seeker"]) {
    --wp-accent: var(--wp-sys-role-seeker-accent);
    --wp-on-accent: var(--wp-sys-role-seeker-on-accent);
    --wp-accent-container: var(--wp-sys-role-seeker-container);
    --wp-on-accent-container: var(--wp-sys-role-seeker-on-container);
    --wp-accent-solid: var(--wp-sys-role-seeker-solid);
    --wp-on-accent-solid: var(--wp-sys-role-seeker-on-solid);
  }

  /* Reduced motion: every duration token is instant (04 §4.4). */
  .wp-root[data-motion="reduced"] {
    --wp-motion-duration-fast: 0ms;
    --wp-motion-duration-base: 0ms;
    --wp-motion-duration-slow: 0ms;
    --wp-motion-duration-deliberate: 0ms;
  }

  @media (prefers-reduced-motion: reduce) {
    .wp-root[data-motion="system"] {
      --wp-motion-duration-fast: 0ms;
      --wp-motion-duration-base: 0ms;
      --wp-motion-duration-slow: 0ms;
      --wp-motion-duration-deliberate: 0ms;
    }
  }
</style>
