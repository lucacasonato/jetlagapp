<!--
  Story harness for FeedList: a conversation that takes new messages, loads
  earlier pages, toggles reactions, plays voice messages and retries queued
  ones. It plays the part of the screen that owns the data (SCR-09).
-->
<script lang="ts">
  import { FIXTURE_TIME_ZONE } from "@jetlag/fixtures";
  import { feedMessages, feedReadout } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import MediaViewer from "../media/MediaViewer.svelte";
  import type { MediaItem } from "../media/media.ts";
  import { thumbRect } from "../media/origin.ts";
  import { storyAuthors, storyDays, storyDaysNow, storyFeed, storyOlder } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { FeedActions, FeedItem, MessageItem } from "./feed.ts";
  import FeedList from "./FeedList.svelte";
  import { plainBlocks } from "./rich.ts";

  interface Props {
    scenario?: "mixed" | "empty" | "short" | "days" | "unread";
  }

  const { scenario = "mixed" }: Props = $props();

  /** The feed with its "new messages" line early, so a screenful follows it. */
  function storyUnread(): FeedItem[] {
    const all = storyFeed();
    const line = all.find((item) => item.type === "unread")!;
    const rest = all.filter((item) => item !== line);
    return [...rest.slice(0, 4), line, ...rest.slice(4)];
  }

  // svelte-ignore state_referenced_locally
  let items = $state<FeedItem[]>(
    scenario === "empty"
      ? []
      : scenario === "short"
      ? storyFeed().slice(0, 4)
      : scenario === "days"
      ? storyDays()
      : scenario === "unread"
      ? storyUnread()
      : storyFeed(),
  );
  let pages = $state(0);
  let loading = $state(false);
  let counter = $state(0);
  let viewer = $state(false);
  let viewerItems = $state<MediaItem[]>([]);
  let viewerIndex = $state(0);
  let located = $state(false);

  // svelte-ignore state_referenced_locally
  const start = scenario === "days" ? storyDaysNow() : storyClockStart().add({ hours: 1 });
  const [me, ana] = storyAuthors();

  function update(id: string, change: (item: MessageItem) => MessageItem): void {
    items = items.map((item) => (item.id === id && item.type === "message" ? change(item) : item));
  }

  function append(own: boolean): void {
    counter += 1;
    const author = own ? me! : ana!;
    items = [...items, {
      type: "message",
      id: `new-${counter}`,
      at: start.add({ minutes: 20 + counter }),
      author,
      own,
      content: { kind: "text", blocks: plainBlocks(`${author.name.userText} ${counter}`) },
    }];
  }

  function loadOlder(): void {
    if (loading || pages >= 2) return;
    loading = true;
    // The next page arrives after the current frame, as a network answer would.
    queueMicrotask(() => {
      pages += 1;
      items = [...storyOlder(pages), ...items];
      loading = false;
    });
  }

  const actions: FeedActions = {
    canEdit: (item) => item.own && item.content.kind === "text",
    onReact: (id, emoji) =>
      update(id, (item) => {
        const current = item.reactions ?? [];
        const found = current.find((r) => r.emoji === emoji);
        const next = found === undefined
          ? [...current, { emoji, count: 1, own: true }]
          : found.own
          ? current.map((r) => r.emoji === emoji ? { ...r, count: r.count - 1, own: false } : r).filter((r) => r.count > 0)
          : current.map((r) => r.emoji === emoji ? { ...r, count: r.count + 1, own: true } : r);
        return { ...item, reactions: next };
      }),
    onRetry: (id) =>
      update(id, (item) => ({
        ...item,
        delivery: { state: "delivered", deliveredAt: start.add({ minutes: 20 }) },
      })),
    onPlay: (id) =>
      update(id, (item) =>
        item.content.kind === "voice"
          ? {
            ...item,
            content: {
              ...item.content,
              playback: { state: "playing", position: item.content.playback?.position ?? Temporal.Duration.from({ seconds: 0 }), rate: item.content.playback?.rate ?? 1 },
              played: true,
            },
          }
          : item),
    onPause: (id) =>
      update(id, (item) =>
        item.content.kind === "voice" && item.content.playback !== undefined
          ? { ...item, content: { ...item.content, playback: { ...item.content.playback, state: "paused" } } }
          : item),
    onOpenMedia: (id, index) => {
      const item = items.find((candidate) => candidate.id === id);
      if (item?.type !== "message" || item.content.kind !== "media") return;
      // The viewer pages through every picture of the conversation, in feed order.
      const all = items.flatMap((candidate) =>
        candidate.type === "message" && candidate.content.kind === "media" ? candidate.content.items : []
      );
      const opened = item.content.items[index];
      viewerItems = all.map((thumb) => ({
        id: thumb.id,
        kind: thumb.kind,
        src: thumb.src ?? "",
        alt: thumb.alt,
      }));
      viewerIndex = Math.max(0, all.findIndex((thumb) => thumb.id === opened?.id));
      viewer = true;
    },
    onOpenLocation: () => (located = true),
  };
</script>

<ClockStage {start} scrub={false}>
  <Stack gap="300">
    <Inline gap="200" wrap>
      <Button label={feedMessages.action.receive} variant="secondary" onPress={() => append(false)} />
      <Button label={feedMessages.action.send} variant="secondary" onPress={() => append(true)} />
    </Inline>
    <div class="frame">
      <FeedList
        {items}
        {actions}
        hasOlder={scenario === "mixed" && pages < 2}
        loadingOlder={loading}
        onLoadOlder={loadOlder}
        now={start}
        timeZone={scenario === "days" ? FIXTURE_TIME_ZONE : undefined}
      />
    </div>
    <Text msg={feedReadout.loaded(pages)} role="footnote" tone="secondary" />
    {#if located}<Text msg={feedMessages.openedLocation} role="footnote" tone="secondary" />{/if}
  </Stack>
  <MediaViewer
    bind:open={viewer}
    items={viewerItems}
    bind:index={viewerIndex}
    origin={(item) => thumbRect(item.id)}
  />
</ClockStage>

<style>
  .frame {
    block-size: 28rem;
    overflow: hidden;
    border-radius: var(--wp-radius-md);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }
</style>
