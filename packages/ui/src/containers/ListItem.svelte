<!--
  One row (04 §5.3): leading content, a title, a subtitle, `detail` content
  under them (a line of small status items) and trailing content.
  With `onPress` the row is one button, so its content is read as one label
  and the trailing content must not hold controls. Without it the row is
  plain content and can.

  `actions` are the row's swipe actions. A touch swipe along the row reveals
  them (iOS and Android looks). They are always also in a "More actions" menu
  button at the end of the row, which is how keyboard, screen reader and
  mouse users reach them, so nothing depends on a swipe.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import SplitRow from "../foundations/SplitRow.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import { type ActionSpec, buttonVariant } from "../internal/actions.ts";
  import IconButton from "../actions/IconButton.svelte";
  import { pixels } from "../overlays/anchored.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    title: TextContent;
    subtitle?: TextContent | undefined;
    leading?: Snippet | undefined;
    /** Small content under the title and subtitle, such as a status line. */
    detail?: Snippet | undefined;
    trailing?: Snippet | undefined;
    onPress?: (() => void) | undefined;
    /** Show a chevron at the end. Default: on when the row can be pressed. */
    chevron?: boolean | undefined;
    disabled?: boolean;
    actions?: readonly ActionSpec[];
  }

  const {
    title,
    subtitle,
    leading,
    detail,
    trailing,
    onPress,
    chevron,
    disabled = false,
    actions = [],
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const showChevron = $derived(chevron ?? (onPress !== undefined && trailing === undefined));
  const touch = $derived(theme.look !== "web");

  // iOS separators start where the text starts, so they follow the width of
  // the leading content (an avatar). Android insets them to the row padding.
  let leadingWidth = $state(0);
  const separatorStart = $derived(
    theme.look === "ios" && leading !== undefined
      ? `calc(var(--wp-space-400) + ${leadingWidth}px + var(--wp-space-300))`
      : theme.look === "web"
      ? "0px"
      : "var(--wp-space-400)",
  );

  // The menu form of the swipe actions.
  let menuOpen = $state(false);
  let menuButton = $state<HTMLButtonElement>();
  const menuItems = $derived(
    actions.map((action, index) => ({
      id: String(index),
      label: action.label,
      destructive: action.variant === "destructive",
      disabled: action.disabled ?? false,
    })),
  );

  // Swiping. The row slides to show the actions behind it.
  let offset = $state(0);
  let swiped = $state(false);
  let dragging = $state(false);
  let panel = $state<HTMLElement>();
  let drag: { x: number; y: number; start: number; captured: boolean; id: number } | undefined;
  const START = 8;

  const rtl = $derived(theme.dir === "rtl");
  /** The sign of "toward the end edge". Swiping toward the start reveals. */
  const towardStart = $derived(rtl ? 1 : -1);

  function width(): number {
    return panel?.offsetWidth ?? 0;
  }

  function down(event: PointerEvent): void {
    if (!touch || actions.length === 0 || event.pointerType === "mouse") return;
    drag = {
      x: event.clientX,
      y: event.clientY,
      start: offset,
      captured: false,
      id: event.pointerId,
    };
  }

  function move(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.captured) {
      if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(dy)) return;
      drag.captured = true;
      dragging = true;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    const reach = width() * towardStart;
    const next = drag.start + dx;
    offset = reach < 0 ? Math.max(reach, Math.min(0, next)) : Math.min(reach, Math.max(0, next));
  }

  function up(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const done = drag;
    drag = undefined;
    dragging = false;
    if (!done.captured) return;
    swiped = Math.abs(offset) > width() / 2;
    offset = swiped ? width() * towardStart : 0;
  }

  function press(action: ActionSpec): void {
    action.onPress?.();
    swiped = false;
    offset = 0;
  }
</script>

{#snippet content()}
  <span class="content" data-detail={detail !== undefined || undefined}>
    {#if leading !== undefined}
      <span class="leading" bind:clientWidth={leadingWidth}>{@render leading()}</span>
    {/if}
    <span class="text">
      <Text msg={title} role="body" tone="inherit" />
      {#if subtitle !== undefined}
        <Text msg={subtitle} role="callout" tone="secondary" />
      {/if}
    </span>
    {#if trailing !== undefined}<span class="trailing">{@render trailing()}</span>{/if}
    {#if showChevron}
      <span class="chevron"><Icon name="ui.chevronRight" size={theme.look === "ios" ? "sm" : "md"} /></span>
    {/if}
    {#if detail !== undefined}<span class="detail">{@render detail()}</span>{/if}
  </span>
{/snippet}

{#snippet more()}
  <span class={["more", touch && "quiet"]}>
    <IconButton
      bind:element={menuButton}
      icon="ui.more"
      label={messages.ui.moreActions}
      onPress={() => (menuOpen = !menuOpen)}
    />
  </span>
{/snippet}

<li
  class="item"
  data-look={theme.look}
  data-disabled={disabled || undefined}
  style:--wp-separator-start={separatorStart}
>
  {#if actions.length > 0}
    <div class="swipe" bind:this={panel} inert={!swiped}>
      {#each actions as action, index (index)}
        <Button
          label={action.label}
          variant={buttonVariant(action.variant, "secondary")}
          disabled={action.disabled ?? false}
          onPress={() => press(action)}
        />
      {/each}
    </div>
  {/if}
  <!-- A swipe is a touch shortcut. The menu button is the other way to the same actions. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="face"
    data-swiped={swiped || undefined}
    data-dragging={dragging || undefined}
    style:--wp-swipe={pixels(offset)}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={() => {
      drag = undefined;
      dragging = false;
      offset = swiped ? width() * towardStart : 0;
    }}
  >
    {#if onPress !== undefined}
      <SplitRow
        {onPress}
        {disabled}
        radius="none"
        hitSlop="none"
        actions={actions.length > 0 ? more : undefined}
      >
        {@render content()}
      </SplitRow>
    {:else}
      <div class="main static" aria-disabled={disabled || undefined}>{@render content()}</div>
      {#if actions.length > 0}{@render more()}{/if}
    {/if}
  </div>
  {#if actions.length > 0}
    <Menu
      bind:open={menuOpen}
      anchor={menuButton}
      label={title}
      items={menuItems}
      placement="bottom-end"
      onSelect={(id) => actions[Number(id)]?.onPress?.()}
    />
  {/if}
</li>

<style>
  .item {
    position: relative;
    overflow: hidden;
    list-style: none;
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  /* The separator above every row but the first. It is drawn on top of the
     row so the swipe can slide the face without it. */
  .item + :global(.item)::after {
    content: "";
    position: absolute;
    inset-block-start: 0;
    inset-inline: var(--wp-separator-start, 0px) 0;
    block-size: 1px;
    background: var(--wp-sys-border-subtle);
    pointer-events: none;
  }

  /* Both ends stop at the row's content inset, on iOS and Android. */
  .item:not([data-look="web"]) + :global(.item)::after {
    inset-inline-end: var(--wp-space-400);
  }

  .face {
    position: relative;
    display: flex;
    align-items: stretch;
    background: inherit;
    translate: var(--wp-swipe, 0) 0;
    transition: translate var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
    touch-action: pan-y;
  }

  .face[data-dragging] {
    transition: none;
  }

  .swipe {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding-inline: var(--wp-space-200);
    background: var(--wp-sys-surface-sunken);
  }

  .main,
  .face > :global(.wp-split-row) {
    flex: 1;
    min-inline-size: 0;
  }

  /* When the trailing content and the title do not fit side by side, the
     trailing content moves to a line of its own (end-aligned) instead of
     squeezing the title to one letter per line. */
  .content {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-400);
    min-inline-size: 0;
  }

  .static .content {
    min-block-size: var(--wp-size-target-min);
  }

  .main[aria-disabled="true"],
  .item[data-disabled] .main {
    color: var(--wp-sys-text-disabled);
  }

  /* The row's actions sit in the row (`SplitRow`); the button keeps its own
     inset, so a touch look that hides it leaves no gap. */
  .item {
    --wp-row-actions-inset: 0px;
    /* The row clips, so the focus ring is drawn inside it. */
    --wp-row-ring-offset: -3px;
    --wp-row-halo: inset 0 0 0 5px var(--wp-sys-focus-halo);
  }

  .leading,
  .trailing,
  .chevron {
    display: inline-flex;
    flex: none;
    align-items: center;
  }

  .trailing {
    flex: 0 1 auto;
    justify-content: flex-end;
    max-inline-size: 100%;
    margin-inline-start: auto;
  }

  .trailing,
  .chevron {
    color: var(--wp-sys-text-secondary);
  }

  .item[data-look="ios"] .chevron {
    color: var(--wp-sys-text-tertiary);
  }

  /* The title keeps room for a name (9rem) before anything wraps. The lines
     start at the start edge, next to the leading content, whatever the
     direction of the text in them (a right-to-left name in a left-to-right
     row is not pushed to the far edge). */
  .text {
    display: flex;
    flex: 1 1 9rem;
    flex-direction: column;
    align-items: flex-start;
    min-inline-size: 0;
  }

  .text > :global(*) {
    max-inline-size: 100%;
  }

  /* A row with a detail line is a grid: the leading content spans both
     lines, the title and the trailing content are on the first, and the
     detail line runs under both, from the title's start edge to the end. */
  .content[data-detail] {
    display: grid;
    grid-template-columns: auto minmax(9rem, 1fr) auto auto;
    align-items: center;
    gap: var(--wp-space-050) 0;
  }

  .content[data-detail] .leading {
    grid-column: 1;
    grid-row: 1 / span 2;
    margin-inline-end: var(--wp-space-300);
  }

  .content[data-detail] .text {
    grid-column: 2;
    grid-row: 1;
  }

  .content[data-detail] .trailing,
  .content[data-detail] .chevron {
    grid-row: 1;
    margin-inline-start: var(--wp-space-300);
  }

  .content[data-detail] .trailing {
    grid-column: 3;
  }

  .content[data-detail] .chevron {
    grid-column: 4;
  }

  .detail {
    grid-column: 2 / -1;
    grid-row: 2;
    min-inline-size: 0;
  }

  .more {
    display: inline-flex;
    align-items: center;
    padding-inline-end: var(--wp-space-100);
  }

  /* Touch looks swipe. The button stays for the keyboard and screen readers,
     and shows when it has focus. */
  .more.quiet:not(:focus-within) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
