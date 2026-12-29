<!--
  Story harness for reacting (03 §6.2): a short chat whose reactions toggle,
  with its own reaction prefs (a few emoji already used) and a haptics service
  that writes what it was asked to play. `show` opens a state on load: the
  held message on a phone or the pill on the web (`open`), the full picker
  (`picker`), or its editor (`edit`).
-->
<script lang="ts">
  import { feedMessages, feedReadout } from "@jetlag/fixtures/messages";
  import { onMount, tick } from "svelte";
  import { setHapticsContext } from "../context/haptics.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { CHAT, storyAuthors, storyMedia, storyPeaks } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { Reaction, ReplyPreview } from "./feed.ts";
  import { type TextContent, userText, type UserText } from "../msg.ts";
  import Composer from "./Composer.svelte";
  import MediaMessage from "./MediaMessage.svelte";
  import MessageBubble from "./MessageBubble.svelte";
  import VoiceMessage from "./VoiceMessage.svelte";
  import { ReactionPrefsStore, setReactionPrefsContext } from "./reaction-prefs.ts";
  import { plainBlocks } from "./rich.ts";

  interface Props {
    show?: "none" | "open" | "picker" | "edit";
    /** Which message `show` opens on. */
    target?: "other" | "own";
  }

  const { show = "none", target = "other" }: Props = $props();

  const messages = getMessagesContext();
  const start = storyClockStart().add({ hours: 1 });
  const [me, ana, ben] = storyAuthors();
  const at = (minutes: number) => start.subtract({ minutes });

  let haptics = $state<string[]>([]);
  setHapticsContext({
    impact: (style) => (haptics = [...haptics, `impact:${style}`]),
    notify: (kind) => (haptics = [...haptics, `notify:${kind}`]),
    selection: () => (haptics = [...haptics, "selection"]),
  });

  const prefs = new ReactionPrefsStore();
  for (const emoji of ["\u{1F389}", "\u{1F389}", "\u{2764}\u{FE0F}", "\u{1F64F}", "\u{1F62E}", "\u{1F4AA}"]) prefs.use(emoji);
  setReactionPrefsContext(prefs);

  let reactions = $state<Record<string, Reaction[]>>({
    other: [{ emoji: "\u{1F44D}", count: 2, own: false }],
    long: [],
    own: [{ emoji: "\u{1F525}", count: 1, own: true }, { emoji: "\u{1F602}", count: 2, own: false }],
    photo: [],
    voice: [],
  });
  const photo = storyMedia(1);
  let last = $state<string>();

  function toggle(id: string, emoji: string): void {
    const list = reactions[id] ?? [];
    const found = list.find((reaction) => reaction.emoji === emoji);
    const next = found === undefined
      ? [...list, { emoji, count: 1, own: true }]
      : found.own
      ? list.map((r) => (r === found ? { ...r, count: r.count - 1, own: false } : r)).filter((r) => r.count > 0)
      : list.map((r) => (r === found ? { ...r, count: r.count + 1, own: true } : r));
    reactions = { ...reactions, [id]: next };
  }

  const action = (name: string) => () => (last = name);

  // The composer under the chat: a reply (a swipe, or Reply in the actions)
  // shows what it answers there.
  let draft = $state("");
  let replyTo = $state<ReplyPreview>();
  function reply(id: string, author: UserText, excerpt: TextContent): void {
    last = "reply";
    replyTo = { id, author, excerpt };
  }

  let root = $state<HTMLElement>();

  const named = (scope: ParentNode | null | undefined, key: string) =>
    Array.from(scope?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
      (button) => button.getAttribute("aria-label") === messages.resolve({ key }),
    );

  onMount(() => {
    if (show === "none") return;
    let cancelled = false;
    void (async () => {
      await tick();
      const message = root?.querySelector(`[data-demo="${target}"]`);
      const add = named(message, "feed.reaction.add");
      if (add !== undefined) add.click();
      else message?.querySelector("[role=group]")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      if (show === "open") return;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (cancelled) return;
      named(document, "feed.reaction.more")?.click();
      if (show === "picker") return;
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (cancelled) return;
      Array.from(document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"))
        .find((button) => button.textContent?.trim() === messages.resolve({ key: "feed.emoji.edit" }))
        ?.click();
    })();
    return () => {
      cancelled = true;
    };
  });
</script>

<ClockStage {start} scrub={false}>
  <div class="chat" bind:this={root}>
    <Stack gap="200">
      <div data-demo="other">
        <MessageBubble
          author={ana!}
          sentAt={at(12)}
          blocks={plainBlocks(CHAT.hello)}
          reactions={reactions["other"]}
          onReact={(emoji) => toggle("other", emoji)}
          onReply={() => reply("other", ana!.name, userText(CHAT.hello))}
          onCopy={action("copy")}
        />
      </div>
      <div data-demo="long">
        <MessageBubble
          author={ben!}
          sentAt={at(8)}
          blocks={plainBlocks(CHAT.long)}
          reactions={reactions["long"]}
          onReact={(emoji) => toggle("long", emoji)}
          onReply={() => reply("long", ben!.name, userText(CHAT.long))}
          onCopy={action("copy")}
        />
      </div>
      <div data-demo="photo">
        <MediaMessage
          author={ana!}
          sentAt={at(6)}
          media={photo}
          reactions={reactions["photo"]}
          onOpen={action("open")}
          onReact={(emoji) => toggle("photo", emoji)}
          onReply={() => reply("photo", ana!.name, feedMessages.name.photo)}
        />
      </div>
      <div data-demo="voice">
        <VoiceMessage
          author={ben!}
          sentAt={at(5)}
          duration={Temporal.Duration.from({ seconds: 12 })}
          waveform={storyPeaks()}
          reactions={reactions["voice"]}
          onPlay={action("play")}
          onReact={(emoji) => toggle("voice", emoji)}
          onReply={() => reply("voice", ben!.name, feedMessages.voiceExcerpt)}
        />
      </div>
      <div data-demo="own">
        <MessageBubble
          author={me!}
          own
          sentAt={at(4)}
          blocks={plainBlocks(CHAT.short)}
          reactions={reactions["own"]}
          onReact={(emoji) => toggle("own", emoji)}
          onReply={() => reply("own", me!.name, userText(CHAT.short))}
          onCopy={action("copy")}
          onEdit={action("edit")}
          onDelete={action("delete")}
        />
      </div>
    </Stack>
    <Composer
      bind:value={draft}
      {replyTo}
      onSend={() => (draft = "")}
      onClearReply={() => (replyTo = undefined)}
    />
    <div class="readout">
      {#if last !== undefined}<Text msg={feedReadout.lastAction(last)} role="footnote" tone="secondary" />{/if}
      <Text msg={feedReadout.haptics(haptics.join(", "))} role="footnote" tone="secondary" />
    </div>
  </div>
</ClockStage>

<style>
  .chat {
    display: grid;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    min-block-size: 32rem;
    padding: var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-base);
    box-shadow: inset 0 0 0 1px var(--wp-sys-border-subtle);
    align-content: end;
  }

  .readout {
    display: grid;
    gap: var(--wp-space-050);
  }
</style>
