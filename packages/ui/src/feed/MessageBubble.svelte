<!--
  One message in the feed (04 §5.6): the frame every kind of message shares
  (author, bubble, time, reactions, delivery) and the text body. Media, voice
  and location messages pass their own content as `children` and keep the
  rest.

  - Text comes as the server's markdown tree (`blocks`) and is rendered by
    `RichText`, never as raw text or HTML.
  - A deleted message shows "Message deleted" and nothing of its content.
  - While it waits in the outbox the bubble has a dashed outline and
    `DeliveryStatus` says why; sending, failed and delivered follow the ladder
    of 04 §5.9.12. The outline is not the only signal: the status has words.
  - `grouped` continues the previous bubble of the same author, so the name
    and avatar are not repeated.
  - Phone looks (iOS, Android): a long press lifts the bubble over the
    blurred chat (`MessageFocus`), with the quick reactions above it and
    reply, copy, edit and delete below. "+" opens the full picker as a sheet.
    A swipe towards the end of the line replies. No button is drawn beside
    each bubble: the "More actions" button, which opens the same layer, is
    there for the keyboard and screen readers and shows when it has focus.
  - Web look: hovering a bubble shows a reaction button and "More actions".
    The reaction button opens the quick reactions above the bubble
    (`ReactionPopup`), whose "+" opens the picker in a popover. "More
    actions", a right click and the context menu key open the action menu.
  - Reacting with an emoji counts it in the viewer's reaction prefs, which
    keep the pill's defaults and the picker's "Frequently used".
  - A run of messages from one author shares one name (above the first bubble)
    and one avatar (beside the last), and reactions hang under their bubble.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { useHaptics } from "../context/haptics.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Avatar from "../display/Avatar.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatInstant } from "../format/formatters.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { MenuItem } from "../overlays/menu.ts";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import type { RichBlock } from "./feed.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import MessageFocus from "./MessageFocus.svelte";
  import ReactionBar from "./ReactionBar.svelte";
  import { useReactionPrefs } from "./reaction-prefs.ts";
  import ReactionPopup from "./ReactionPopup.svelte";
  import {
    SWIPE_SLOP,
    SWIPE_START,
    SWIPE_THRESHOLD,
    type SwipeState,
    swipeMove,
    swipeOffset,
    swipeProgress,
    swipeReplies,
  } from "./swipe-reply.ts";
  import RichText from "./RichText.svelte";

  interface Props extends MessageFrameProps {
    blocks?: readonly RichBlock[] | undefined;
    deleted?: boolean;
    /** Content other than text. */
    children?: Snippet | undefined;
    /** Draws no padding around the content, for media. */
    flush?: boolean;
    /** Lays the time over the bottom of the content, for media alone. */
    overlayMeta?: boolean;
  }

  const {
    author,
    own = false,
    grouped = false,
    groupedWithNext = false,
    sentAt,
    blocks,
    deleted = false,
    edited = false,
    replyTo,
    reactions = [],
    delivery,
    children,
    flush = false,
    overlayMeta = false,
    onReact,
    onReply,
    onCopy,
    onEdit,
    onDelete,
    onRetry,
    onFailureDetails,
    onJumpToReply,
    now,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();

  // A long press, a swipe to reply and a reaction each land with feedback,
  // as in the system's own message lists.
  const haptics = useHaptics();
  const prefsStore = useReactionPrefs();
  let prefs = $state.raw(prefsStore.value);
  $effect(() => prefsStore.subscribe((next) => (prefs = next)));

  let actionButton = $state<HTMLButtonElement>();
  let reactButton = $state<HTMLButtonElement>();
  let bubbleElement = $state<HTMLElement>();
  let messageElement = $state<HTMLElement>();
  /** Web: the action menu, and the quick reactions over the bubble. */
  let menuOpen = $state(false);
  let pillOpen = $state(false);
  /** Phones: the held message with its reactions and actions. */
  let focusOpen = $state(false);
  const touchLook = $derived(look.value !== "web");

  // Long press and swipe to reply (phone looks). The swipe's rules are in
  // `swipe-reply.ts`; here they meet the pointer.
  const HOLD = 450;
  let gesture: {
    id: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    swipe: SwipeState;
  } | undefined;
  /** The finger's distance on a swipe that is under way, 0 otherwise. */
  let pull = $state(0);
  const swiping = $derived(pull > 0);

  function clearTimer(): void {
    if (gesture?.timer !== undefined) clearTimeout(gesture.timer);
    if (gesture !== undefined) gesture.timer = undefined;
  }

  function down(event: PointerEvent): void {
    if (!touchLook || deleted || event.button !== 0) return;
    // A press on a photo, a video or the play button may still be a long
    // press or a swipe: a short one is theirs (open, play), a held one opens
    // the layer, which then swallows the click that follows. Links, sliders
    // and fields keep their own gestures.
    if ((event.target as Element).closest("a, [role=slider], input, textarea") !== null) return;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      swipe: SWIPE_START,
      timer: !holdable
        ? undefined
        : setTimeout(() => {
          if (gesture === undefined) return;
          // The layer takes over the press: its release is the layer's.
          gesture = undefined;
          pull = 0;
          openFocus(true);
        }, HOLD),
    };
  }

  function move(event: PointerEvent): void {
    if (gesture === undefined || event.pointerId !== gesture.id) return;
    const rtl = getComputedStyle(event.currentTarget as Element).direction === "rtl";
    const dx = (event.clientX - gesture.x) * (rtl ? -1 : 1);
    const dy = event.clientY - gesture.y;
    if (Math.abs(dx) > SWIPE_SLOP || Math.abs(dy) > SWIPE_SLOP) clearTimer();
    if (onReply === undefined) return;
    const before = gesture.swipe.axis;
    const next = swipeMove(gesture.swipe, dx, dy);
    gesture.swipe = next.state;
    if (next.state.axis === "other") {
      // Scrolling, or a drag the other way: the swipe lets it be.
      gesture = undefined;
      pull = 0;
      return;
    }
    if (next.state.axis !== "reply") return;
    if (before !== "reply") {
      try {
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone: the swipe ends with its last event.
      }
    }
    pull = next.state.distance;
    if (next.tick) haptics.selection();
  }

  function up(event: PointerEvent): void {
    if (gesture === undefined || event.pointerId !== gesture.id) return;
    clearTimer();
    const replied = swipeReplies(gesture.swipe);
    gesture = undefined;
    pull = 0;
    if (replied) onReply?.();
  }

  function cancelGesture(): void {
    clearTimer();
    gesture = undefined;
    pull = 0;
  }

  const entries: MenuItem[] = $derived.by((): MenuItem[] => {
    if (deleted) return [];
    const list: MenuItem[] = [];
    if (onReply !== undefined) list.push({ id: "reply", label: { key: "feed.action.reply" }, icon: "feed.reply" });
    if (onCopy !== undefined) list.push({ id: "copy", label: { key: "feed.action.copy" }, icon: "game.copy" });
    if (onEdit !== undefined) list.push({ id: "edit", label: { key: "feed.action.edit" }, icon: "feed.edit" });
    if (onDelete !== undefined) {
      list.push({ id: "delete", label: { key: "feed.action.delete" }, icon: "feed.trash", destructive: true });
    }
    return list;
  });

  /** Something to show on a long press: reactions or actions. */
  const holdable = $derived(!deleted && (entries.length > 0 || onReact !== undefined));

  /** The layer was opened by a press that is still down. */
  let focusHeld = $state(false);

  function openFocus(held = false): void {
    haptics.impact("medium");
    focusHeld = held;
    focusOpen = true;
  }

  function react(emoji: string): void {
    if (onReact === undefined) return;
    haptics.selection();
    if (!ownReactions.includes(emoji)) prefsStore.use(emoji);
    onReact(emoji);
  }

  function select(id: string): void {
    menuOpen = false;
    if (id === "reply") onReply?.();
    else if (id === "copy") onCopy?.();
    else if (id === "edit") onEdit?.();
    else if (id === "delete") onDelete?.();
  }

  function contextMenu(event: MouseEvent): void {
    if (touchLook) {
      if (!holdable) return;
      event.preventDefault();
      // A touch's context menu comes while the finger is still down.
      if (!focusOpen) openFocus(gesture !== undefined);
      return;
    }
    if (entries.length === 0) return;
    event.preventDefault();
    menuOpen = true;
  }

  function moreActions(): void {
    if (touchLook) openFocus();
    else menuOpen = true;
  }

  const time = $derived(formatInstant(messages.formatContext, sentAt, { timeStyle: "short" }));
  const phase = $derived(delivery?.state);
  const waiting = $derived(phase === "queued" || phase === "sending");
  const showDelivery = $derived(delivery !== undefined && !(phase === "delivered" && deleted));
  const canReact = $derived(onReact !== undefined && !deleted);
  const ownReactions = $derived(reactions.filter((r) => r.own).map((r) => r.emoji));
  const accessibleName = $derived(
    messages.resolve({
      key: own ? "feed.message.labelOwn" : "feed.message.label",
      params: { author: messages.resolve(author.name), time },
    }),
  );
</script>

<div
  bind:this={messageElement}
  class="message"
  data-own={own || undefined}
  data-grouped={grouped || undefined}
  data-ends={!groupedWithNext || undefined}
  data-look={look.value}
  data-delivery={phase}
  data-deleted={deleted || undefined}
>
  {#if !own && !grouped}
    <span class="author" data-side={author.side}>
      <Text msg={author.name} role="label" tone="inherit" maxLines={1} />
    </span>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="row"
    data-touch={touchLook || undefined}
    style:--pull="{swipeOffset(pull)}px"
    style:--cue={swipeProgress(pull)}
    data-swiping={swiping || undefined}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={cancelGesture}
  >
    {#if !own}
      <span class="avatar">
        {#if !groupedWithNext}
          <Avatar name={author.name} src={author.src} size="sm" ring={author.side ?? "none"} />
        {/if}
      </span>
    {/if}
    {#if pull > 0}
      <span class="reply-cue" data-ready={pull >= SWIPE_THRESHOLD || undefined} aria-hidden="true">
        <Icon name="feed.reply" size="sm" />
      </span>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      bind:this={bubbleElement}
      class={["bubble", !touchLook && "wp-selectable"]}
      data-flush={flush || undefined}
      data-waiting={waiting || undefined}
      data-failed={phase === "failed" || undefined}
      data-lifted={focusOpen || undefined}
      role="group"
      aria-label={accessibleName}
      oncontextmenu={contextMenu}
    >
      {#if replyTo !== undefined && !deleted}
        <div class="quote">
          {#if onJumpToReply !== undefined}
            <Pressable onPress={onJumpToReply} radius="sm">
              <span class="quote-face">
                <Text msg={replyTo.author} role="label" tone="inherit" maxLines={1} />
                <Text msg={replyTo.excerpt} role="footnote" tone="inherit" maxLines={2} />
              </span>
            </Pressable>
          {:else}
            <span class="quote-face">
              <Text msg={replyTo.author} role="label" tone="inherit" maxLines={1} />
              <Text msg={replyTo.excerpt} role="footnote" tone="inherit" maxLines={2} />
            </span>
          {/if}
        </div>
      {/if}
      <div class="content" data-flush={flush || undefined}>
        {#if deleted}
          <span class="deleted">
            <Icon name="feed.trash" size="sm" />
            <Text msg={{ key: "feed.message.deleted" }} role="body" tone="inherit" />
          </span>
        {:else if children !== undefined}
          {@render children()}
        {:else if blocks !== undefined}
          <RichText {blocks} />
        {/if}
      </div>
      <div class="meta" data-flush={flush || undefined} data-overlay={(flush && overlayMeta) || undefined}>
        {#if edited && !deleted}
          <Text msg={{ key: "feed.message.edited" }} role="caption" tone="inherit" />
        {/if}
        <time datetime={sentAt.toString()}><Text msg={{ key: "feed.message.time", params: { at: sentAt } }} role="caption" tone="inherit" numeric /></time>
      </div>
    </div>
    {#if (touchLook && holdable) || (!touchLook && (entries.length > 0 || canReact))}
      <span class="actions" data-touch={touchLook || undefined}>
        {#if !touchLook && canReact}
          <IconButton
            bind:element={reactButton}
            icon="feed.smile"
            label={{ key: "feed.reaction.add" }}
            onPress={() => (pillOpen = !pillOpen)}
          />
        {/if}
        {#if touchLook || entries.length > 0}
          <IconButton
            bind:element={actionButton}
            icon="ui.more"
            label={{ key: "common.action.moreActions" }}
            onPress={moreActions}
          />
        {/if}
      </span>
    {/if}
  </div>
  {#if reactions.length > 0 && !deleted}
    <div class="under">
      <ReactionBar {reactions} onToggle={onReact === undefined ? undefined : react} />
    </div>
  {/if}
  {#if delivery !== undefined && showDelivery}
    <div class="under">
      <DeliveryStatus
        state={delivery.state}
        queuedAt={delivery.queuedAt}
        deadline={delivery.deadline}
        deliveredAt={delivery.deliveredAt}
        attempts={delivery.attempts}
        nextRetryAt={delivery.nextRetryAt}
        problem={delivery.problem}
        variant="inline"
        align={own ? "end" : "start"}
        {onRetry}
        onDetails={onFailureDetails}
        {now}
      />
    </div>
  {/if}
</div>

{#if touchLook}
  {#if holdable}
    <MessageFocus
      bind:open={focusOpen}
      held={focusHeld}
      source={bubbleElement}
      label={accessibleName}
      {own}
      reactions={prefs.defaults}
      selected={ownReactions}
      items={entries}
      onReact={onReact === undefined ? undefined : react}
      onSelect={select}
    />
  {/if}
{:else}
  {#if entries.length > 0}
    <Menu
      bind:open={menuOpen}
      anchor={actionButton}
      label={{ key: "feed.message.actionsLabel" }}
      items={entries}
      placement="bottom-end"
      onSelect={select}
    />
  {/if}
  {#if canReact}
    <ReactionPopup
      bind:open={pillOpen}
      anchor={bubbleElement}
      frame={messageElement}
      trigger={reactButton}
      {own}
      reactions={prefs.defaults}
      selected={ownReactions}
      onPick={react}
    />
  {/if}
{/if}

<style>
  /* Avatar column, then the bubble's. The avatar sits beside the bubble only;
     the name, the reactions and the delivery line stay in the bubble's column. */
  .message {
    --bubble-bg: var(--wp-sys-surface-raised);
    --bubble-fg: var(--wp-sys-text-primary);
    --avatar-space: calc(var(--wp-size-avatar-sm) + var(--wp-space-200));
    display: grid;
    gap: var(--wp-space-050);
    justify-items: start;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .message[data-own] {
    justify-items: end;
    --bubble-bg: var(--wp-accent-container);
    --bubble-fg: var(--wp-on-accent-container);
  }

  .author {
    padding-inline: var(--wp-space-200);
    margin-inline-start: var(--avatar-space);
    color: var(--wp-sys-text-secondary);
  }

  .author[data-side="seeker"] {
    color: var(--wp-sys-role-seeker-accent);
  }

  .author[data-side="hider"] {
    color: var(--wp-sys-role-hider-accent);
  }

  .under {
    max-inline-size: min(100%, 36rem);
  }

  .message:not([data-own]) .under {
    margin-inline-start: var(--avatar-space);
  }

  .avatar {
    display: inline-flex;
    flex: none;
    inline-size: var(--wp-size-avatar-sm);
    margin-inline-end: var(--wp-space-200);
    align-self: flex-end;
  }

  .row {
    position: relative;
    display: flex;
    gap: var(--wp-space-100);
    align-items: center;
    min-inline-size: 0;
    max-inline-size: 100%;
    transform: translateX(var(--pull, 0px));
  }

  .message[data-own] .row {
    flex-direction: row-reverse;
  }

  /* A phone: the page scrolls up and down, the row takes the sideways pull.
     It follows the finger while swiping and springs back when let go. */
  .row[data-touch] {
    touch-action: pan-y;
    -webkit-touch-callout: none;
  }

  .row[data-touch]:not([data-swiping]) {
    transition: transform var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
  }

  .row[data-touch] .bubble {
    -webkit-user-select: none;
    user-select: none;
  }

  /* The system's own long press on a picture (its callout, or a drag) would
     take the press from the message. */
  .row[data-touch] :global(img),
  .row[data-touch] :global(video) {
    -webkit-touch-callout: none;
    -webkit-user-drag: none;
    user-select: none;
  }

  /* The reply arrow, in the space the message leaves: it fades and grows in
     with the swipe, and turns to the accent once letting go would reply. */
  .reply-cue {
    position: absolute;
    inset-inline-start: calc(var(--pull, 0px) * -1 + var(--wp-space-100));
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-size-icon-lg);
    block-size: var(--wp-size-icon-lg);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-role-neutral-container);
    color: var(--wp-sys-text-secondary);
    opacity: var(--cue, 0);
    scale: calc(0.5 + var(--cue, 0) * 0.5);
    transition: scale var(--wp-motion-duration-fast) var(--wp-motion-easing-out),
      color var(--wp-motion-duration-fast) var(--wp-motion-easing-out);
  }

  .reply-cue[data-ready] {
    color: var(--wp-accent);
    scale: 1.1;
  }

  /* Text and time share the last line when they fit, and the time wraps
     under the text when they don't. */
  .bubble {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0 var(--wp-space-200);
    box-sizing: border-box;
    min-inline-size: 0;
    max-inline-size: min(100%, 36rem);
    overflow: hidden;
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-radius-lg);
    background: var(--bubble-bg);
    color: var(--bubble-fg);
  }

  /* Held on a phone: the lifted copy stands in for it. */
  .bubble[data-lifted] {
    visibility: hidden;
  }

  .bubble[data-flush] {
    display: grid;
    gap: 0;
    padding: 0;
  }

  .message[data-look="ios"] .bubble {
    border-radius: var(--wp-radius-xl);
  }

  /* Inside a run the corners next to its neighbours are small. */
  .message:not([data-own]) .bubble {
    border-start-start-radius: var(--wp-radius-xs);
  }

  .message:not([data-own])[data-ends] .bubble {
    border-end-start-radius: var(--wp-radius-xs);
  }

  .message:not([data-own]):not([data-grouped]) .bubble {
    border-start-start-radius: var(--wp-radius-lg);
  }

  .message:not([data-own]):not([data-ends]) .bubble {
    border-end-start-radius: var(--wp-radius-xs);
  }

  .message[data-own] .bubble {
    border-end-end-radius: var(--wp-radius-xs);
  }

  .bubble[data-waiting] {
    border-style: dashed;
    border-color: var(--wp-sys-status-pending-fg);
  }

  .bubble[data-failed] {
    border-color: var(--wp-sys-status-danger-fg);
  }

  .quote {
    flex: 1 0 100%;
    margin-block-end: var(--wp-space-100);
    border-inline-start: var(--wp-space-050) solid var(--wp-accent);
    border-radius: var(--wp-radius-xs);
    background: color-mix(in srgb, currentColor 8%, transparent);
  }

  .quote-face {
    display: grid;
    padding: var(--wp-space-100) var(--wp-space-200);
    text-align: start;
  }

  .content {
    flex: 0 1 auto;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .deleted {
    display: inline-flex;
    gap: var(--wp-space-100);
    align-items: center;
    font-style: italic;
    opacity: 0.8;
  }

  .meta {
    display: flex;
    flex: none;
    gap: var(--wp-space-100);
    justify-content: flex-end;
    margin-inline-start: auto;
    padding-block-start: var(--wp-space-050);
    opacity: 0.75;
    white-space: nowrap;
  }

  .meta[data-flush] {
    padding: var(--wp-space-100) var(--wp-space-300) var(--wp-space-200);
  }

  /* Media alone: the time sits on a scrim in the corner of the picture. */
  .meta[data-overlay] {
    position: absolute;
    inset-block-end: var(--wp-space-200);
    inset-inline-end: var(--wp-space-200);
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-overlay);
    color: var(--wp-sys-text-on-overlay);
    opacity: 1;
    pointer-events: none;
  }

  .actions {
    display: inline-flex;
  }

  /* On a phone the button is for the keyboard and screen readers: out of
     sight, in reach, and drawn when it has focus. */
  .actions[data-touch]:not(:focus-within) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  @media (hover: hover) {
    .actions:not([data-touch]) {
      opacity: 0;
    }

    .row:hover .actions,
    .row:focus-within .actions {
      opacity: 1;
    }
  }
</style>
