<!--
  One item of the feed list: picks the component for the kind of item and
  gives it the actions the viewer may use. The list measures and positions it.

  Actions are offered only where they make sense: reply, react, edit and
  delete wait until the message is delivered, copy needs text, and a deleted
  message has none.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Text from "../foundations/Text.svelte";
  import type { FeedActions, FeedItem, MessageItem, RichCardItem } from "./feed.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import LocationPinMessage from "./LocationPinMessage.svelte";
  import MediaMessage from "./MediaMessage.svelte";
  import MessageBubble from "./MessageBubble.svelte";
  import RichCardMessage from "./RichCardMessage.svelte";
  import SystemEventMessage from "./SystemEventMessage.svelte";
  import VoiceMessage from "./VoiceMessage.svelte";

  interface Props {
    item: FeedItem;
    grouped?: boolean;
    groupedWithNext?: boolean;
    actions: FeedActions;
    card?: Snippet<[RichCardItem]> | undefined;
    now?: Temporal.Instant | undefined;
  }

  const { item, grouped = false, groupedWithNext = false, actions, card, now }: Props = $props();

  const forItem = <A extends unknown[]>(
    fn: ((id: string, ...args: A) => void) | undefined,
    id: string,
  ) => (fn === undefined ? undefined : (...args: A) => fn(id, ...args));

  function frameOf(message: MessageItem): MessageFrameProps {
    const settled = message.delivery === undefined || message.delivery.state === "delivered";
    const live = settled && message.content.kind !== "deleted";
    return {
      author: message.author,
      own: message.own,
      grouped,
      groupedWithNext,
      sentAt: message.at,
      edited: message.edited,
      replyTo: message.replyTo,
      reactions: message.reactions,
      delivery: message.delivery,
      onReact: live ? forItem(actions.onReact, message.id) : undefined,
      onReply: live ? forItem(actions.onReply, message.id) : undefined,
      onCopy: live && message.content.kind === "text" ? forItem(actions.onCopy, message.id) : undefined,
      onEdit: live && (actions.canEdit?.(message) ?? false) ? forItem(actions.onEdit, message.id) : undefined,
      onDelete: live && (actions.canDelete?.(message) ?? message.own) ? forItem(actions.onDelete, message.id) : undefined,
      onRetry: forItem(actions.onRetry, message.id),
      onFailureDetails: forItem(actions.onFailureDetails, message.id),
      onJumpToReply: message.replyTo === undefined ? undefined : forItem(actions.onJump, message.replyTo.id),
      now,
    };
  }

  const frame = $derived(item.type === "message" ? frameOf(item) : undefined);
</script>

{#if item.type === "message" && frame !== undefined}
  {#if item.content.kind === "text"}
    <MessageBubble {...frame} blocks={item.content.blocks} />
  {:else if item.content.kind === "deleted"}
    <MessageBubble {...frame} deleted />
  {:else if item.content.kind === "media"}
    <MediaMessage
      {...frame}
      media={item.content.items}
      caption={item.content.caption}
      onOpen={forItem(actions.onOpenMedia, item.id)}
      onRetryUpload={forItem(actions.onRetryUpload, item.id)}
    />
  {:else if item.content.kind === "voice"}
    <VoiceMessage
      {...frame}
      duration={item.content.duration}
      waveform={item.content.waveform}
      ready={item.content.ready}
      playable={item.content.src !== undefined}
      playback={item.content.playback}
      played={item.content.played ?? false}
      playedBy={item.content.playedBy}
      upload={item.content.upload}
      onPlay={forItem(actions.onPlay, item.id)}
      onPause={forItem(actions.onPause, item.id)}
      onSeek={forItem(actions.onSeek, item.id)}
      onRate={forItem(actions.onRate, item.id)}
    />
  {:else}
    <LocationPinMessage
      {...frame}
      label={item.content.label}
      accuracy={item.content.accuracy}
      staticMap={item.content.staticMap}
      onOpen={forItem(actions.onOpenLocation, item.id)}
      onDirections={forItem(actions.onDirections, item.id)}
    />
  {/if}
{:else if item.type === "system"}
  <SystemEventMessage
    event={item.event}
    at={item.at}
    params={item.params}
    variant={item.variant}
    detail={item.detail}
    away={item.away}
    counts={item.counts}
    onJump={actions.onJump}
  />
{:else if item.type === "card"}
  {#if card !== undefined}
    <RichCardMessage
      kind={item.kind}
      at={item.at}
      title={item.title}
      summary={item.summary}
      detail={item.detail}
      delivery={item.delivery}
      bare={item.bare}
      onOpen={forItem(actions.onOpenCard, item.id)}
      onRetry={forItem(actions.onRetry, item.id)}
      onFailureDetails={forItem(actions.onFailureDetails, item.id)}
      {now}
    >
      {@render card(item)}
    </RichCardMessage>
  {:else}
    <RichCardMessage
      kind={item.kind}
      at={item.at}
      title={item.title}
      summary={item.summary}
      detail={item.detail}
      delivery={item.delivery}
      bare={item.bare}
      onOpen={forItem(actions.onOpenCard, item.id)}
      onRetry={forItem(actions.onRetry, item.id)}
      onFailureDetails={forItem(actions.onFailureDetails, item.id)}
      {now}
    />
  {/if}
{:else if item.type === "unread"}
  <div class="unread" role="separator">
    <Text
      msg={item.away === undefined
        ? { key: "feed.list.unread", params: { count: item.count } }
        : { key: "feed.list.unreadAway", params: { count: item.count, away: item.away } }}
      role="label"
      tone="inherit"
    />
  </div>
{/if}

<style>
  .unread {
    display: flex;
    gap: var(--wp-space-300);
    align-items: center;
    color: var(--wp-sys-status-danger-fg);
  }

  .unread::before,
  .unread::after {
    content: "";
    flex: 1;
    block-size: var(--wp-border-frame-chip);
    background: currentColor;
  }
</style>
