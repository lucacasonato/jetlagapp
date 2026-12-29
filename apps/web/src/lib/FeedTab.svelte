<!--
  The body of the Feed tab (controller, 03 §6): follows the feed controller of
  the open game and hands what it holds to the view. The channel is the
  route's; the composer's text, one draft for each channel, is the screen's.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { type MessageItem, ReactionPrefsStore, setReactionPrefsContext } from "@jetlag/ui";
  import { EDIT_WINDOW } from "@jetlag/rules";
  import { onDestroy, onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import type { FeedSnapshot } from "./controllers/feed.ts";
  import { storageOrUndefined } from "./controllers/identity.ts";
  import { linkReactionPrefs } from "./controllers/reaction-prefs.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill, questionPath } from "./screens.ts";
  import FeedView from "../views/FeedView.svelte";
  import GameStateFrame from "../views/GameStateFrame.svelte";

  const { app } = getAppContext();
  const runtime = getGameRuntime();
  const { feed } = runtime;

  // A visit to the tab: what is "new" is decided now, before the list is
  // drawn, from what is unread now. Leaving it ends the visit, so coming back
  // starts a new one (a tab that stays mounted is told by the game shell).
  feed.setActive(true);
  onDestroy(() => feed.setActive(false));

  let snapshot = $state.raw<FeedSnapshot>(feed.snapshot());
  let text = $state("");
  let shown = $state("everyone");
  // A message rewritten keeps the draft of its channel safe meanwhile.
  let editingId = $state<string | undefined>(undefined);

  const voice = feed.voice();

  // The pill's defaults and the picker's most used, kept for this user.
  const reactionPrefs = new ReactionPrefsStore();
  setReactionPrefsContext(reactionPrefs);
  void linkReactionPrefs(app.account, storageOrUndefined("localStorage"), (storage) =>
    reactionPrefs.useStorage(storage)
  );

  onMount(() => {
    snapshot = feed.snapshot();
    return feed.onChange(() => {
      snapshot = feed.snapshot();
    });
  });

  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);

  // The route names the channel.
  $effect(() => {
    if (ready === undefined) return;
    feed.selectChannel(page.params["channel"] ?? "everyone");
  });

  // Another channel has its own draft.
  $effect(() => {
    const channel = ready?.channel;
    if (channel === undefined || channel === shown) return;
    feed.setDraft(shown, text);
    text = feed.draftOf(channel);
    shown = channel;
  });

  $effect(() => {
    const editing = ready?.editing;
    if (editing !== undefined && editing.id !== editingId) {
      feed.setDraft(shown, text);
      editingId = editing.id;
      text = editing.text;
    } else if (editing === undefined && editingId !== undefined) {
      editingId = undefined;
      text = feed.draftOf(shown);
    }
  });

  $effect(() => {
    if (editingId === undefined) feed.setDraft(shown, text);
  });

  // A message whose file is added again puts its words back, once.
  let restored = 0;
  $effect(() => {
    const restore = ready?.restore;
    if (restore === undefined || restore.n === restored) return;
    restored = restore.n;
    if (restore.channel === shown) text = restore.text;
  });

  function canEdit(item: MessageItem): boolean {
    const { content } = item;
    if (!item.own || item.delivery !== undefined) return false;
    if (content.kind !== "text" && content.kind !== "media") return false;
    const age = item.at.until(app.http.serverClock.now());
    return Temporal.Duration.compare(age, EDIT_WINDOW) < 0;
  }

  function openChannel(id: string): void {
    void goto(
      fill("/games/:gameId/feed/:channel?", {
        ...page.params,
        channel: id === "everyone" ? "" : id,
      }),
      { replaceState: true },
    );
  }

  function openQuestion(id: string): void {
    if (id.startsWith("curse-")) {
      void goto(fill("/games/:gameId/curses/:curseId", {
        ...page.params,
        curseId: id.replace(/^curse-/, ""),
      }));
      return;
    }
    void goto(questionPath(page.params, id.replace(/^question-/, ""), "feed"));
  }

  function send(options: { override: boolean }): void {
    const value = text;
    text = "";
    void feed.send(value, options);
  }
</script>

{#if ready === undefined}
  <GameStateFrame state="loading" />
{:else}
  <FeedView
    state={ready}
    bind:text
    {voice}
    {canEdit}
    onChannel={openChannel}
    onSend={send}
    onReact={(id, emoji) => void feed.react(id, emoji)}
    onReply={(id) => feed.reply(id)}
    onCopy={(id) => void feed.copy(id)}
    onEdit={(id) => feed.startEdit(id)}
    onDelete={(id) => void feed.remove(id)}
    onRetry={(id) => void feed.retry(id)}
    onFailureDetails={(id) => feed.showFailure(id)}
    onCloseFailure={() => feed.closeFailure()}
    onReattach={(id) => void feed.reattach(id)}
    onSendWithout={(id) => void feed.sendWithout(id)}
    onDiscard={(id) => void feed.discard(id)}
    onOpenMedia={(id, index) => feed.openMedia(id, index)}
    onRetryUpload={(id, index) => void feed.retryFile(id, index)}
    onCloseMedia={() => feed.closeMedia()}
    onPageMedia={(index) => feed.pageMedia(index)}
    onPlay={(id) => feed.play(id)}
    onPause={() => feed.pause()}
    onSeek={(id, position) => feed.seek(id, position)}
    onRate={(_id, rate) => feed.setRate(rate)}
    onOpenLocation={() => feed.openLocation()}
    onDirections={(id) => feed.directions(id)}
    onOpenQuestion={openQuestion}
    onViewed={(id) => feed.viewed(id)}
    onPosition={(position) => feed.rememberPosition(position)}
    onCapture={() => void feed.capture()}
    onPick={() => void feed.pick()}
    onAttachFiles={(files) => void feed.attachFiles(files)}
    onRedactAttachment={(id) => feed.openRedact(id)}
    redact={{
      onTool: (tool) => feed.redact({ kind: "tool", tool }),
      onMark: (mark) => feed.redact({ kind: "mark", mark }),
      onUndo: () => feed.redact({ kind: "undo" }),
      onReset: () => feed.redact({ kind: "reset" }),
      onDismissReminder: () => feed.redact({ kind: "dismiss" }),
      onSend: () => void feed.applyRedact(),
      onCancel: () => feed.cancelRedact(),
    }}

    onShareLocation={() => void feed.shareLocation()}
    onRemoveAttachment={(id) => feed.removeAttachment(id)}
    onClearReply={() => feed.clearReply()}
    onCancelEdit={() => feed.cancelEdit()}
    onDismissHint={() => feed.dismissVoiceHint()}
    onDismissNotice={() => feed.dismissNotice()}
  />
{/if}
