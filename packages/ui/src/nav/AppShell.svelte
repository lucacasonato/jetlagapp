<!--
  The frame around every screen (04 §3.5, §5.3): the navigation for the
  window size, the content, and the slots for game chrome. The navigation is
  data (`nav`, `value`, `onChange`), so the same shell serves every look.

  Window classes, from the shell's own width (not the screen's): compact is
  under 600 px, medium 600 to 839, expanded 840 and up. `windowClass` sets one
  for tests and the gallery.
  - compact: a bottom bar. `TabBar` (iOS and web looks) or `NavigationBar`
    (Android look).
  - medium: a navigation rail.
  - expanded: the `Sidebar` (web and iOS looks) or the rail (Android look),
    and the `secondary` pane next to the content, if there is one.
  `chrome="native"` is the iOS shell with a native tab bar: the bottom bar is
  then a placeholder that reserves the room the native bar covers, at every
  size (see `TabBar`).

  In the iOS look the bottom bar floats (the native bar, or the capsule of
  `TabBar`). The content area then runs on under it, to the bottom edge, and
  `--wp-bar-overlap` says how much of it the bar (and the strip above it)
  covers. A `StackScreen` keeps its content above the bar, unless it asks to
  run on under it (`underBar`, a map).

  Landmarks: the navigation is a `nav`, the content a `main`. Game status
  lives in the content area, never in bars: `activeStripSlot` sits above the
  content and `returnToGameSlot` above the bottom bar. Both are hidden when
  not given. In a short window (a phone in landscape) the strip folds away
  while the keyboard is open, so a field and its screen keep their room
  (`KeyboardFold`). `variant` is `app` (root tabs) or `game` (in-game tabs) and only
  marks the shell: the caller passes the tab set that goes with it.
-->
<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import { getFullScreenOverlays } from "./full-screen.ts";
  import KeyboardFold from "./KeyboardFold.svelte";
  import NavigationBar from "./NavigationBar.svelte";
  import Sidebar from "./Sidebar.svelte";
  import TabBar from "./TabBar.svelte";
  import {
    type NavChrome,
    type NavItem,
    type WindowClass,
    windowClassFor,
  } from "./types.ts";

  interface Props {
    nav: readonly NavItem[];
    value?: string | undefined;
    content: Snippet;
    /** Shown next to the content in expanded windows. */
    secondary?: Snippet | undefined;
    variant?: "app" | "game";
    chrome?: NavChrome;
    windowClass?: WindowClass | undefined;
    navLabel?: TextContent | undefined;
    activeStripSlot?: Snippet | undefined;
    returnToGameSlot?: Snippet | undefined;
    /** Shown above the items of the sidebar and the rail. */
    brand?: Snippet | undefined;
    onChange?: ((id: string) => void) | undefined;
    onReselect?: ((id: string) => void) | undefined;
  }

  const {
    nav,
    value,
    content,
    secondary,
    variant = "app",
    chrome = "web",
    windowClass,
    navLabel,
    activeStripSlot,
    returnToGameSlot,
    brand,
    onChange,
    onReselect,
  }: Props = $props();

  const theme = getThemeContext();

  // A full-screen overlay covers the app, so the bars go. They keep their
  // room, so nothing moves under the overlay as it comes and goes.
  const fullScreen = getFullScreenOverlays();
  // svelte-ignore state_referenced_locally
  let covered = $state(fullScreen?.active ?? false);
  $effect(() => {
    if (fullScreen === undefined) return;
    covered = fullScreen.active;
    return fullScreen.onActiveChange((active) => (covered = active));
  });
  // A full-screen page: the bars give up their room as well.
  // svelte-ignore state_referenced_locally
  let paged = $state(fullScreen?.pageActive ?? false);
  $effect(() => {
    if (fullScreen === undefined) return;
    paged = fullScreen.pageActive;
    return fullScreen.onPageChange((active) => (paged = active));
  });

  // A modal layer (a sheet, a dialog) covers the bottom bar only.
  // svelte-ignore state_referenced_locally
  let barCovered = $state(fullScreen?.bottomBarHidden ?? false);
  $effect(() => {
    if (fullScreen === undefined) return;
    barCovered = fullScreen.bottomBarHidden;
    return fullScreen.onBottomBarChange((hidden) => (barCovered = hidden));
  });

  let root = $state<HTMLElement>();
  let measured = $state<WindowClass>("compact");

  onMount(() => {
    if (root === undefined) return;
    const el = root;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const update = (): void => {
      measured = windowClassFor(el.clientWidth / rem);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  });

  const size = $derived(windowClass ?? measured);
  const native = $derived(chrome === "native");
  const sideNav = $derived(!native && size !== "compact");
  const rail = $derived(size === "medium" || theme.look === "android");
  const bottomBar = $derived(native || size === "compact");
  /** The bottom bar floats over the content (iOS). */
  const floating = $derived(bottomBar && (native || theme.look === "ios"));
  let bottomHeight = $state(0);
  const overlap = $derived(floating ? `${bottomHeight}px` : undefined);
  /** The strip is folded away for the keyboard (a short window). */
  let stripFolded = $state(false);
</script>

<div
  class="shell"
  bind:this={root}
  data-look={theme.look}
  data-window={size}
  data-variant={variant}
  data-chrome={chrome}
  data-bottom-bar={bottomBar || undefined}
  data-floating-bar={floating || undefined}
  style:--wp-bar-overlap={overlap}
  data-covered={covered || undefined}
  data-bar-covered={barCovered || undefined}
  data-paged={paged || undefined}
  data-strip-folded={stripFolded || undefined}
>
  {#if sideNav}
    <Sidebar
      items={nav}
      {value}
      variant={rail ? "rail" : "full"}
      label={navLabel}
      header={brand}
      {onChange}
      {onReselect}
    />
  {/if}

  <div class="column">
    {#if activeStripSlot !== undefined}
      <div class="strip">
        <KeyboardFold short bind:folded={stripFolded}>
          {@render activeStripSlot()}
        </KeyboardFold>
      </div>
    {/if}

    <div class="panes">
      <main class="main">{@render content()}</main>
      {#if secondary !== undefined && size === "expanded"}
        <div class="secondary" data-pane="secondary">{@render secondary()}</div>
      {/if}
    </div>

    <div class="bottom" bind:clientHeight={bottomHeight}>
      {#if returnToGameSlot !== undefined}
        <div class="return">{@render returnToGameSlot()}</div>
      {/if}

      {#if bottomBar}
        {#if theme.look === "android" && !native}
          <NavigationBar items={nav} {value} label={navLabel} {onChange} {onReselect} />
        {:else}
          <TabBar items={nav} {value} {chrome} label={navLabel} {onChange} {onReselect} />
        {/if}
      {/if}
    </div>
  </div>
</div>

<style>
  .shell {
    display: flex;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    overflow: hidden;
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
  }

  /* A full-screen page (the map editor on a phone) reaches the bottom edge:
     the bottom bar gives up its room, and the page pads for the home
     indicator itself. */
  .shell[data-paged] :global(nav.bar),
  .shell[data-paged] :global(.reserve[data-chrome="native"]) {
    display: none;
  }

  .shell[data-paged] .panes {
    --wp-safe-bottom: initial;
  }

  /* Hidden, not removed: out of the picture and the accessibility tree. */
  .shell[data-covered] :global(nav.side),
  .shell[data-covered] :global(nav.bar),
  .shell[data-bar-covered] :global(nav.bar) {
    visibility: hidden;
  }

  .column {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
  }

  .panes {
    display: flex;
    flex: 1;
    min-block-size: 0;
  }

  .main {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
  }

  .secondary {
    position: relative;
    display: flex;
    flex: 0 0 min(24rem, 40%);
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
    border-inline-start: 1px solid var(--wp-sys-border-subtle);
  }

  .strip,
  .return {
    flex: none;
  }

  .bottom {
    display: flex;
    flex: none;
    flex-direction: column;
  }

  /* A floating bar: the content runs on under it, and it is drawn over the
     content. */
  .shell[data-floating-bar] .main {
    margin-block-end: calc(-1 * var(--wp-bar-overlap, 0px));
  }

  .shell[data-floating-bar] .bottom {
    position: relative;
    z-index: 1;
    pointer-events: none;
  }

  .shell[data-floating-bar] .bottom > :global(*) {
    pointer-events: auto;
  }

  /* The strip is the top of the screen: it takes the top inset (its first
     element pads for it and draws under the status bar), and the screens
     below it do not pad for it again. An empty strip leaves it to them. */
  .strip:not(:empty) {
    --wp-strip-inset-top: var(--wp-inset-top, env(safe-area-inset-top, 0px));
  }

  .strip:not(:empty) + .panes {
    --wp-inset-top: 0px;
  }

  /* Folded for the keyboard in a short window: the screens take the top
     inset again. */
  .shell[data-strip-folded] .strip + .panes {
    --wp-inset-top: inherit;
  }

  /* A tab bar below the screens takes the bottom inset (the home
     indicator): actions pinned to a screen's bottom do not pad for it again.
     `--wp-safe-bottom` is what they pad by; without a tab bar it is unset and
     they fall back to the inset. */
  .shell[data-bottom-bar] .panes {
    --wp-safe-bottom: 0px;
  }
</style>
