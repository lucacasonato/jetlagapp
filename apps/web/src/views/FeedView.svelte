<!--
  The Feed tab (03 §6): the channel switcher, the list of messages, system
  lines and cards, and the composer at the bottom. It fills the body of its
  screen and the list scrolls inside, so the composer stays above the keyboard
  (the screen's body pads for `--wp-keyboard-inset`). On a wide window the
  column keeps a readable width. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Composer,
    type ComposerVoice,
    Dialog,
    FeedList,
    CurseCard,
    getMessagesContext,
    MediaViewer,
    PhotoRedactor,
    thumbRect,
    QuestionCard,
    SegmentedControl,
    type FeedActions,
    type FeedPosition,
    type MessageItem,
    type RichCardItem,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { FeedViewState } from "./feed.ts";
  import type { RedactorActions } from "./redact.ts";

  interface Props {
    state: FeedViewState;
    voice: ComposerVoice | undefined;
    /** Whether a message can still be rewritten. */
    canEdit: (item: MessageItem) => boolean;
    onChannel: (id: string) => void;
    onSend: (options: { override: boolean }) => void;
    onReact: (id: string, emoji: string) => void;
    onReply: (id: string) => void;
    onCopy: (id: string) => void;
    onEdit: (id: string) => void;
    onDelete: (id: string) => void;
    onRetry: (id: string) => void;
    onFailureDetails: (id: string) => void;
    onCloseFailure: () => void;
    /** A message whose file failed: add the file again. */
    onReattach: (id: string) => void;
    /** A message whose file failed: send it without that file. */
    onSendWithout: (id: string) => void;
    /** Drops a message that was not sent. */
    onDiscard: (id: string) => void;
    onOpenMedia: (id: string, index: number) => void;
    /** "Try again" on one file of a message. */
    onRetryUpload: (id: string, index: number) => void;
    onCloseMedia: () => void;
    /** The viewer moved to another file of the conversation. */
    onPageMedia: (index: number) => void;
    onPlay: (id: string) => void;
    onPause: () => void;
    onSeek: (id: string, position: Temporal.Duration) => void;
    onRate: (id: string, rate: 1 | 1.5 | 2) => void;
    onOpenLocation: () => void;
    onDirections: (id: string) => void;
    onOpenQuestion: (id: string) => void;
    onViewed: (id: string) => void;
    onPosition: (position: FeedPosition) => void;
    onCapture: () => void;
    onPick: () => void;
    /** Pictures picked on the page: a hider writing where seekers read. */
    onAttachFiles: (files: File[]) => void;
    onRedactAttachment: (id: string) => void;
    redact: RedactorActions;
    onShareLocation: () => void;
    onRemoveAttachment: (id: string) => void;
    onClearReply: () => void;
    onCancelEdit: () => void;
    onDismissHint: () => void;
    onDismissNotice: () => void;
  }

  // The composer's text. The screen keeps a draft for each channel.
  let { text = $bindable(""), ...props }: Props & { text?: string } = $props();
  const messages = getMessagesContext();
  const editor = $derived(props.state.redactor);


  let list = $state<ReturnType<typeof FeedList>>();
  let confirmDelete = $state<string | undefined>(undefined);
  let showFailure = $state(false);
  let viewing = $state(false);

  $effect(() => {
    showFailure = props.state.failure !== undefined;
  });
  $effect(() => {
    viewing = props.state.viewer !== undefined;
  });

  const NAMES = {
    everyone: ref("game.feed.channel.everyone"),
    seekers: ref("game.feed.channel.seekers"),
    team: ref("game.feed.channel.team"),
  } as const;

  const options = $derived(
    props.state.channels.map((channel) => ({
      value: channel.id,
      label: channel.unread > 0
        ? ref("game.feed.channel.withUnread", {
          name: messages.resolve(NAMES[channel.kind]),
          count: channel.unread,
        })
        : NAMES[channel.kind],
    })),
  );

  const label = $derived(
    NAMES[
      props.state.channels.find((c) => c.id === props.state.channel)?.kind ??
        "everyone"
    ],
  );

  const actions = $derived<FeedActions>({
    canEdit: props.canEdit,
    onReact: props.onReact,
    onReply: props.onReply,
    onCopy: props.onCopy,
    onEdit: props.onEdit,
    onDelete: (id) => (confirmDelete = id),
    onRetry: props.onRetry,
    onFailureDetails: props.onFailureDetails,
    onOpenMedia: props.onOpenMedia,
    onRetryUpload: props.onRetryUpload,
    onPlay: props.onPlay,
    onPause: () => props.onPause(),
    onSeek: props.onSeek,
    onRate: props.onRate,
    onOpenLocation: () => props.onOpenLocation(),
    onDirections: props.onDirections,
    onOpenCard: props.onOpenQuestion,
    onJump: (id) => list?.scrollToItem(id),
  });

  const attach = $derived(props.state.attachments);

  /** A file that failed can be added again, left out, or the message dropped. */
  function failureActions(failure: NonNullable<FeedViewState["failure"]>) {
    const close = {
      label: ref("common.action.close"),
      cancel: true,
      variant: "secondary" as const,
    };
    if (failure.file === undefined) return [close];
    const { id } = failure;
    return [
      {
        label: ref("game.feed.failure.addAgain"),
        variant: "primary" as const,
        onPress: () => props.onReattach(id),
      },
      ...(failure.file.canSendWithout
        ? [{
          label: ref("game.feed.failure.sendWithout"),
          variant: "secondary" as const,
          onPress: () => props.onSendWithout(id),
        }]
        : []),
      {
        label: ref("game.feed.failure.discard"),
        variant: "destructive" as const,
        onPress: () => props.onDiscard(id),
      },
      close,
    ];
  }
</script>

{#snippet card(item: RichCardItem)}
  {#each [props.state.curses.get(item.id)] as curse (item.id)}
    {#if curse !== undefined}
      <CurseCard
        name={curse.name}
        text={curse.text}
        state={curse.state}
        viewer={curse.viewer}
        variant="feed"
        timers={curse.timers}
        onPress={() => props.onOpenQuestion(item.id)}
      />
    {/if}
  {/each}
  {#each [props.state.questions.get(item.id)] as question (item.id)}
    {#if question !== undefined}
      <QuestionCard
        {question}
        variant="compact"
        onPress={() => props.onOpenQuestion(item.id)}
      />
    {/if}
  {/each}
{/snippet}

<div
  class="feed"
  data-testid="feed-tab"
  data-channel={props.state.channel}
  data-offline={props.state.offline || undefined}
>
  <div class="column">
    {#if props.state.channels.length > 1}
      <div class="switch" data-testid="feed-channels">
        <SegmentedControl
          label={ref("game.feed.channel.label")}
          {options}
          value={props.state.channel}
          onChange={props.onChannel}
        />
      </div>
    {/if}

    {#if props.state.notice !== undefined}
      <div class="notice" data-testid="feed-notice">
        <Banner
          tone="warning"
          title={props.state.notice}
          dismissible
          onDismiss={props.onDismissNotice}
        />
      </div>
    {/if}

    <div class="list">
      {#key props.state.channel}
        <FeedList
          bind:this={list}
          items={props.state.items}
          {actions}
          {card}
          label={messages.resolve(label)}
          start={props.state.start}
          visit={props.state.visit}
          onViewed={props.onViewed}
          onPosition={props.onPosition}
        />
      {/key}
    </div>

    <div class="composer" data-testid="composer">
      <Composer
        bind:value={text}
        replyTo={props.state.replyTo}
        editing={props.state.editing !== undefined}
        softBlock={props.state.softBlock}
        disabled={!props.state.canPost}
        disabledReason={props.state.disabledReason}
        offline={props.state.offline}
        channel={label}
        attachments={attach}
        voice={props.voice}
        voiceHint={props.state.voiceHint}
        onSend={props.onSend}
        onAttach={props.state.pageAttach ? props.onAttachFiles : undefined}
        attachKinds={["image"]}
        onCapture={props.state.pageAttach ? undefined : props.onCapture}
        onPick={props.state.pageAttach ? undefined : props.onPick}
        onRedactAttachment={props.onRedactAttachment}

        onAttachLocation={props.state.canShareLocation
        ? props.onShareLocation
        : undefined}
        onRemoveAttachment={props.onRemoveAttachment}
        onClearReply={props.onClearReply}
        onCancelEdit={props.onCancelEdit}
        onDismissVoiceHint={props.onDismissHint}
      />
    </div>
  </div>
</div>

<Dialog
  open={confirmDelete !== undefined}
  title={ref("game.feed.delete.title")}
  body={ref("game.feed.delete.body")}
  destructive
  actions={[
    { label: ref("common.action.cancel"), cancel: true, variant: "secondary" },
    {
      label: ref("feed.action.delete"),
      variant: "destructive",
      onPress: () => {
        if (confirmDelete !== undefined) props.onDelete(confirmDelete);
        confirmDelete = undefined;
      },
    },
  ]}
  onDismiss={() => (confirmDelete = undefined)}
/>

{#if props.state.failure !== undefined}
  <Dialog
    bind:open={showFailure}
    title={ref("game.feed.failure.title")}
    body={props.state.failure.text}
    actions={failureActions(props.state.failure)}
    onDismiss={props.onCloseFailure}
  />
{/if}

{#if props.state.viewer !== undefined}
  <MediaViewer
    bind:open={viewing}
    items={props.state.viewer.items}
    index={props.state.viewer.index}
    origin={(item) => thumbRect(item.id)}
    onPage={props.onPageMedia}
    onClose={props.onCloseMedia}
  />
{/if}

{#if editor !== undefined}
  <PhotoRedactor
    open
    src={editor.src}
    alt={ref("game.feed.redact.alt")}
    marks={editor.marks}
    tool={editor.tool}
    busy={editor.busy}
    reminder={editor.reminder
    ? { title: ref("game.feed.redact.reminder") }
    : undefined}
    sendLabel={ref("game.feed.redact.done")}
    onTool={props.redact.onTool}
    onMark={props.redact.onMark}
    onUndo={props.redact.onUndo}
    onReset={props.redact.onReset}
    onSend={props.redact.onSend}
    onCancel={props.redact.onCancel}
    onDismissReminder={props.redact.onDismissReminder}
  />
{/if}


<style>
  .feed {
    display: flex;
    flex-direction: column;
    align-items: center;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
  }

  /* A readable column on a wide window; the whole width on a phone. */
  .column {
    display: flex;
    flex: 1;
    flex-direction: column;
    inline-size: 100%;
    max-inline-size: 48rem;
    min-block-size: 0;
  }

  .switch {
    flex: none;
    padding: var(--wp-space-200) var(--wp-space-300);
    border-block-end: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .notice {
    flex: none;
    padding: var(--wp-space-200) var(--wp-space-300) 0;
  }

  .list {
    flex: 1;
    min-block-size: 0;
  }

  /* Without a bar below (a rail or the sidebar), the composer clears the
     bottom inset (the gesture handle) itself. An open keyboard covers the
     inset: the body's padding for it then does, and this goes with the
     keyboard's own motion so the two add up without a jump. */
  .composer {
    flex: none;
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
    padding-block-end: max(
      0px,
      var(--wp-safe-bottom, var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px))) -
        var(--wp-keyboard-inset, 0px)
    );
    transition: padding-block-end var(--wp-keyboard-duration, 0s)
      var(--wp-keyboard-easing, ease-out);
  }
</style>
