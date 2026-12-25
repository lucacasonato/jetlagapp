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
  - One "More actions" button holds react, reply, copy, edit and delete,
    whichever are given. The context menu key and a long press open it too.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Avatar from "../display/Avatar.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatInstant } from "../format/formatters.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { MenuEntry } from "../overlays/menu.ts";
  import Popover from "../overlays/Popover.svelte";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import type { RichBlock } from "./feed.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import ReactionBar from "./ReactionBar.svelte";
  import ReactionPicker from "./ReactionPicker.svelte";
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

  let actionButton = $state<HTMLButtonElement>();
  let menuOpen = $state(false);
  let pickerOpen = $state(false);

  const entries = $derived.by((): MenuEntry[] => {
    if (deleted) return [];
    const list: MenuEntry[] = [];
    if (onReact !== undefined) list.push({ id: "react", label: { key: "feed.action.react" }, icon: "feed.smile" });
    if (onReply !== undefined) list.push({ id: "reply", label: { key: "feed.action.reply" }, icon: "feed.reply" });
    if (onCopy !== undefined) list.push({ id: "copy", label: { key: "feed.action.copy" }, icon: "game.copy" });
    if (onEdit !== undefined) list.push({ id: "edit", label: { key: "feed.action.edit" }, icon: "feed.edit" });
    if (onDelete !== undefined) {
      list.push({ id: "delete", label: { key: "feed.action.delete" }, icon: "feed.trash", destructive: true });
    }
    return list;
  });

  function select(id: string): void {
    menuOpen = false;
    if (id === "react") pickerOpen = true;
    else if (id === "reply") onReply?.();
    else if (id === "copy") onCopy?.();
    else if (id === "edit") onEdit?.();
    else if (id === "delete") onDelete?.();
  }

  function contextMenu(event: MouseEvent): void {
    if (entries.length === 0) return;
    event.preventDefault();
    menuOpen = true;
  }

  const time = $derived(formatInstant(messages.formatContext, sentAt, { timeStyle: "short" }));
  const phase = $derived(delivery?.state);
  const waiting = $derived(phase === "queued" || phase === "sending");
  const showDelivery = $derived(delivery !== undefined && !(phase === "delivered" && deleted));
  const ownReactions = $derived(reactions.filter((r) => r.own).map((r) => r.emoji));
  const accessibleName = $derived(
    messages.resolve({
      key: own ? "feed.message.labelOwn" : "feed.message.label",
      params: { author: messages.resolve(author.name), time },
    }),
  );
</script>

<div
  class="message"
  data-own={own || undefined}
  data-grouped={grouped || undefined}
  data-look={look.value}
  data-delivery={phase}
  data-deleted={deleted || undefined}
>
  {#if !own}
    <span class="avatar">
      {#if !grouped}
        <Avatar name={author.name} src={author.src} size="sm" ring={author.side ?? "none"} />
      {/if}
    </span>
  {/if}
  <div class="column">
    {#if !own && !grouped}
      <span class="author" data-side={author.side}>
        <Text msg={author.name} role="label" tone="inherit" maxLines={1} />
      </span>
    {/if}
    <div class="row">
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="bubble"
        data-flush={flush || undefined}
        data-waiting={waiting || undefined}
        data-failed={phase === "failed" || undefined}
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
      {#if entries.length > 0}
        <span class="actions">
          <IconButton
            bind:element={actionButton}
            icon="ui.more"
            label={{ key: "common.action.moreActions" }}
            onPress={() => (menuOpen = true)}
          />
        </span>
      {/if}
    </div>
    {#if reactions.length > 0 && !deleted}
      <ReactionBar {reactions} onToggle={onReact} />
    {/if}
    {#if delivery !== undefined && showDelivery}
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
    {/if}
  </div>
</div>

{#if entries.length > 0}
  <Menu
    bind:open={menuOpen}
    anchor={actionButton}
    label={{ key: "feed.message.actionsLabel" }}
    items={entries}
    placement="bottom-end"
    onSelect={select}
  />
  {#if onReact !== undefined}
    <Popover bind:open={pickerOpen} anchor={actionButton} title={{ key: "feed.reaction.pickerTitle" }} placement="bottom-end">
      <ReactionPicker
        selected={ownReactions}
        onPick={(emoji) => {
          pickerOpen = false;
          onReact(emoji);
        }}
      />
    </Popover>
  {/if}
{/if}

<style>
  .message {
    --bubble-bg: var(--wp-sys-surface-raised);
    --bubble-fg: var(--wp-sys-text-primary);
    display: flex;
    gap: var(--wp-space-200);
    align-items: flex-end;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .message[data-own] {
    flex-direction: row-reverse;
    --bubble-bg: var(--wp-accent-container);
    --bubble-fg: var(--wp-on-accent-container);
  }
  .avatar {
    display: inline-flex;
    flex: none;
    inline-size: var(--wp-size-avatar-sm);
    align-self: flex-end;
  }

  .column {
    display: grid;
    gap: var(--wp-space-050);
    min-inline-size: 0;
    max-inline-size: min(100%, 36rem);
  }

  .message[data-own] .column {
    justify-items: end;
  }

  .author {
    padding-inline: var(--wp-space-200);
    color: var(--wp-sys-text-secondary);
  }

  .author[data-side="seeker"] {
    color: var(--wp-sys-role-seeker-accent);
  }

  .author[data-side="hider"] {
    color: var(--wp-sys-role-hider-accent);
  }

  .row {
    display: flex;
    gap: var(--wp-space-100);
    align-items: center;
    min-inline-size: 0;
  }

  .message[data-own] .row {
    flex-direction: row-reverse;
  }

  /* Text and time share the last line when they fit, and the time wraps
     under the text when they don't. */
  .bubble {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--wp-space-050) var(--wp-space-200);
    box-sizing: border-box;
    min-inline-size: 0;
    overflow: hidden;
    padding: var(--wp-space-200) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-radius-lg);
    background: var(--bubble-bg);
    color: var(--bubble-fg);
  }

  .bubble[data-flush] {
    display: grid;
    gap: 0;
    padding: 0;
  }

  .message[data-look="ios"] .bubble {
    border-radius: var(--wp-radius-xl);
  }

  .message:not([data-own]) .bubble {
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

  @media (hover: hover) {
    .actions {
      opacity: 0;
    }

    .row:hover .actions,
    .row:focus-within .actions {
      opacity: 1;
    }
  }
</style>
