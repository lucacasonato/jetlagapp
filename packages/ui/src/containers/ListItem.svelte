<!--
  One row (04 §5.3): leading content, a title, a subtitle and trailing content.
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
  import Pressable from "../foundations/Pressable.svelte";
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
  <span class="content">
    {#if leading !== undefined}<span class="leading">{@render leading()}</span>{/if}
    <span class="text">
      <Text msg={title} role="body" tone="inherit" />
      {#if subtitle !== undefined}
        <Text msg={subtitle} role="callout" tone="secondary" />
      {/if}
    </span>
    {#if trailing !== undefined}<span class="trailing">{@render trailing()}</span>{/if}
    {#if showChevron}<span class="chevron"><Icon name="ui.chevronRight" size="md" /></span>{/if}
  </span>
{/snippet}

<li class="item" data-look={theme.look}>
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
      <div class="main">
        <Pressable {onPress} {disabled} radius="none" hitSlop="none">
          {@render content()}
        </Pressable>
      </div>
    {:else}
      <div class="main static" aria-disabled={disabled || undefined}>{@render content()}</div>
    {/if}
    {#if actions.length > 0}
      <span class={["more", touch && "quiet"]}>
        <IconButton
          bind:element={menuButton}
          icon="ui.more"
          label={messages.ui.moreActions}
          onPress={() => (menuOpen = !menuOpen)}
        />
      </span>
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

  .item + :global(.item) {
    border-block-start: 1px solid var(--wp-sys-border-subtle);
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

  .main {
    flex: 1;
    min-inline-size: 0;
  }

  .main :global(.pressable) {
    display: flex;
    inline-size: 100%;
    justify-content: flex-start;
    text-align: start;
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

  .main[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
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

  /* The title keeps room for a name (9rem) before anything wraps. */
  .text {
    display: flex;
    flex: 1 1 9rem;
    flex-direction: column;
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
