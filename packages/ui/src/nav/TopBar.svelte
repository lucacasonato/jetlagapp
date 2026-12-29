<!--
  The header of a screen (04 §3.5, §5.3). Everything in it is data: the title,
  an optional subtitle, a back action, a leading action and trailing actions
  (`{ icon, label, onPress }`), so no screen draws its own chrome. Game status
  does not go here: it lives in the content (RoleBanner, ActiveStrip).

  The title is the page's level-1 heading. With `largeTitle` it is shown big
  under the bar and `collapsed` moves it into the bar; the screen sets
  `collapsed` from its scroll position (`StackScreen` does). The inline copy
  of a large title is hidden from assistive technology, so the heading is
  read once.

  Looks. iOS: a blurred bar, a centred inline title, a chevron with the
  previous screen's title (`backTitle`) as the back button. Android: Material
  top app bar, the title at the start after an arrow. Web: the same layout as
  Android with neutral type. The bar pads for the top inset.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import IconButton from "../actions/IconButton.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Menu from "../overlays/Menu.svelte";
  import type { TextContent } from "../msg.ts";
  import type { BarAction } from "./types.ts";

  interface Props {
    title: TextContent;
    subtitle?: TextContent | undefined;
    /** Shows the back button. */
    onBack?: (() => void) | undefined;
    /** iOS: the previous screen's title, next to the chevron. */
    backTitle?: TextContent | undefined;
    /** An action at the start, when there is no back button. */
    leading?: BarAction | undefined;
    trailing?: readonly BarAction[];
    largeTitle?: boolean;
    /** With `largeTitle`: the large title has moved into the bar. */
    collapsed?: boolean;
    /** The `id` of the title heading, for `aria-labelledby`. */
    titleId?: string | undefined;
  }

  const {
    title,
    subtitle,
    onBack,
    backTitle,
    leading,
    trailing = [],
    largeTitle = false,
    collapsed = false,
    titleId,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const large = $derived(largeTitle);
  const backName = $derived<TextContent>(
    backTitle === undefined
      ? messages.ui.back
      : { key: "a11y.nav.backTo", params: { title: messages.resolve(backTitle) } },
  );
  const ios = $derived(theme.look === "ios");

  // An action with a menu opens it under its button.
  let menuOf = $state<string>();
  let menuOpen = $state(false);
  const anchors: Record<string, HTMLButtonElement | undefined> = $state({});
  const menuAction = $derived(trailing.find((action) => action.id === menuOf));
</script>

<header
  class="top"
  data-look={theme.look}
  data-large={large || undefined}
  data-collapsed={(large && collapsed) || undefined}
  data-bare={(onBack === undefined && leading === undefined && trailing.length === 0) || undefined}
>
  <div class="row">
    <div class="lead">
      {#if onBack !== undefined}
        {#if ios}
          <span class="back-ios" data-testid="back">
            <Pressable label={backName} onPress={onBack} radius="pill">
              <span class="back-content">
                <Icon name="nav.back" size="md" />
                {#if backTitle !== undefined}
                  <Text msg={backTitle} role="body" tone="inherit" />
                {/if}
              </span>
            </Pressable>
          </span>
        {:else}
          <IconButton icon="nav.backArrow" label={messages.ui.back} onPress={onBack} />
        {/if}
      {:else if leading !== undefined}
        <IconButton icon={leading.icon} label={leading.label} onPress={leading.onPress} />
      {/if}
    </div>

    <div class="inline" data-hidden={(large && !collapsed) || undefined}>
      {#if large}
        <span aria-hidden="true">
          <Text msg={title} role="headline" tone="inherit" />
        </span>
      {:else}
        <Text msg={title} role="headline" tone="inherit" as="h1" id={titleId} />
        {#if subtitle !== undefined}
          <Text msg={subtitle} role="footnote" tone="secondary" />
        {/if}
      {/if}
    </div>

    <div class="trail">
      {#each trailing as action (action.id)}
        {#if action.menu !== undefined}
          <IconButton
            icon={action.icon}
            label={action.label}
            bind:element={anchors[action.id]}
            onPress={() => {
              menuOf = action.id;
              menuOpen = true;
            }}
          />
        {:else}
          <IconButton icon={action.icon} label={action.label} onPress={action.onPress} />
        {/if}
      {/each}
    </div>
  </div>

  {#if large}
    <div class="large">
      <div class="large-inner">
        <Text msg={title} role="title1" tone="inherit" as="h1" id={titleId} />
        {#if subtitle !== undefined}
          <Text msg={subtitle} role="footnote" tone="secondary" />
        {/if}
      </div>
    </div>
  {/if}
</header>

{#if menuAction?.menu !== undefined}
  <Menu
    bind:open={menuOpen}
    anchor={anchors[menuAction.id]}
    label={menuAction.label}
    items={menuAction.menu}
    placement="bottom-end"
    onSelect={(id) => menuAction.menu?.find((item) => item.id === id)?.onPress()}
  />
{/if}

<style>
  .top {
    flex: none;
    box-sizing: border-box;
    padding-block-start: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    padding-inline-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    padding-inline-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    transition: background var(--wp-motion-duration-base) var(--wp-motion-easing-standard),
      box-shadow var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .row {
    display: grid;
    grid-template-columns: minmax(var(--wp-size-target-min), auto) minmax(0, 1fr) minmax(var(--wp-size-target-min), auto);
    align-items: center;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-100);
  }

  .lead,
  .trail {
    display: flex;
    align-items: center;
  }

  .trail {
    justify-content: flex-end;
  }

  .inline {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
    padding-inline: var(--wp-space-200);
    transition: opacity var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .inline[data-hidden] {
    opacity: 0;
  }

  .inline :global(.text) {
    overflow-wrap: break-word;
  }

  /* The large title sits under the bar and folds away as it collapses. */
  .large {
    display: grid;
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--wp-motion-duration-base) var(--wp-motion-easing-standard),
      opacity var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .large-inner {
    min-block-size: 0;
    overflow: hidden;
    padding-inline: var(--wp-space-400);
    padding-block-end: var(--wp-space-200);
  }

  .top[data-collapsed] .large {
    grid-template-rows: 0fr;
    opacity: 0;
  }

  .top[data-collapsed] .large-inner {
    padding-block-end: 0;
  }

  .top[data-collapsed] {
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  /* iOS, a large title with nothing beside it (a tab's root): the empty row
     above it only holds the title once it has collapsed. Until then the
     title sits just under the status bar. */
  .top[data-look="ios"][data-large][data-bare] .row {
    max-block-size: var(--wp-size-target-min);
    overflow: hidden;
    transition: min-block-size var(--wp-motion-duration-base) var(--wp-motion-easing-standard),
      max-block-size var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .top[data-look="ios"][data-large][data-bare]:not([data-collapsed]) .row {
    min-block-size: 0;
    max-block-size: 0;
  }

  .top[data-look="ios"][data-large][data-bare]:not([data-collapsed]) .large-inner {
    padding-block-start: var(--wp-space-200);
  }

  /* iOS: blurred material, a centred inline title. */
  .top[data-look="ios"] {
    background: color-mix(in srgb, var(--wp-sys-surface-base) 82%, transparent);
  }

  @supports (backdrop-filter: blur(1px)) {
    .top[data-look="ios"] {
      backdrop-filter: blur(20px) saturate(1.4);
    }
  }

  .top[data-look="ios"] .inline {
    align-items: center;
    text-align: center;
  }

  .top[data-look="ios"] .inline :global(.text) {
    font-weight: 600;
  }

  .back-ios {
    display: inline-flex;
    --wp-pressable-fg: var(--wp-accent);
  }

  .back-content {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-050);
    padding-inline: var(--wp-space-100) var(--wp-space-200);
  }

  /* Android and web: the title at the start. */
  .top[data-look="android"] .row,
  .top[data-look="web"] .row {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .top[data-look="android"] .inline,
  .top[data-look="web"] .inline {
    align-items: flex-start;
  }

  .top[data-look="web"] {
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .top[data-look="android"][data-collapsed],
  .top[data-look="web"][data-collapsed] {
    background: var(--wp-sys-surface-raised);
  }
</style>
