<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { feedMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import { userText } from "../msg.ts";
  import { CHAT, storyAuthors, storyMedia, storyPeaks, storyStaticMap } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import LocationPinMessage from "./LocationPinMessage.svelte";
  import MediaMessage from "./MediaMessage.svelte";
  import MessageBubble from "./MessageBubble.svelte";
  import PictureDemo from "./PictureDemo.svelte";
  import ReactionBar from "./ReactionBar.svelte";
  import RichCardMessage from "./RichCardMessage.svelte";
  import { plainBlocks } from "./rich.ts";
  import SystemEventMessage from "./SystemEventMessage.svelte";
  import VoiceDemo from "./VoiceDemo.svelte";
  import VoiceMessage from "./VoiceMessage.svelte";
  import Text from "../foundations/Text.svelte";

  const { Story } = defineMeta({
    title: "Feed/Messages",
    component: MessageBubble,
    parameters: { status: "beta" },
  });

  const none = () => {};
  const at = (start: Temporal.Instant, minutes: number) => start.subtract({ minutes });
</script>

<!-- Text from the server's markdown tree: bold, italic, strike, code, a link and a list. Own and other, grouped, long, right to left, edited, deleted, with a reply and reactions. -->
<Story name="TextBubbles">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    {@const [me, ana, ben] = storyAuthors()}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <MessageBubble author={ana!} sentAt={at(start, 30)} blocks={plainBlocks(CHAT.hello)} onReact={none} onReply={none} onCopy={none} />
        <MessageBubble author={ana!} grouped sentAt={at(start, 29)} blocks={plainBlocks(CHAT.short)} />
        <MessageBubble
          author={ben!}
          sentAt={at(start, 25)}
          blocks={CHAT.markdown}
          edited
          replyTo={{ id: "m", author: me!.name, excerpt: userText(CHAT.short) }}
          reactions={[{ emoji: "\u{1F44D}", count: 2, own: false }, { emoji: "\u{1F525}", count: 1, own: true }]}
          onReact={none}
          onJumpToReply={none}
        />
        <MessageBubble author={me!} own sentAt={at(start, 20)} blocks={plainBlocks(CHAT.short)} onReact={none} onEdit={none} onDelete={none} />
        <MessageBubble author={ana!} sentAt={at(start, 18)} blocks={plainBlocks(CHAT.long)} />
        <MessageBubble author={ben!} sentAt={at(start, 15)} blocks={plainBlocks(CHAT.rtl)} />
        <MessageBubble author={ben!} sentAt={at(start, 14)} blocks={CHAT.unsafe} />
        <MessageBubble author={ben!} sentAt={at(start, 12)} deleted />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The delivery ladder on a bubble: queued (dashed, "Not sent yet"), sending, delivered, and failed with the server's reason. -->
<Story name="DeliveryStates">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    {@const [me] = storyAuthors()}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <MessageBubble author={me!} own sentAt={at(start, 3)} blocks={plainBlocks(CHAT.short)} delivery={{ state: "queued", queuedAt: at(start, 3) }} onRetry={none} />
        <MessageBubble author={me!} own sentAt={at(start, 1)} blocks={plainBlocks(CHAT.short)} delivery={{ state: "sending", queuedAt: at(start, 1) }} />
        <MessageBubble author={me!} own sentAt={at(start, 1)} blocks={plainBlocks(CHAT.short)} delivery={{ state: "delivered", deliveredAt: start.subtract({ seconds: 1 }) }} />
        <MessageBubble
          author={me!}
          own
          sentAt={at(start, 6)}
          blocks={plainBlocks(CHAT.short)}
          delivery={{ state: "failed", queuedAt: at(start, 6), problem: feedMessages.reason.stale }}
          onRetry={none}
          onFailureDetails={none}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- One to ten files: a grid of up to four, "+N" on the last. Uploads show waiting, uploading, paused, failed and processing. -->
<Story name="MediaMessages">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    {@const [me, ana] = storyAuthors()}
    {@const pictures = storyMedia(6, "video")}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <MediaMessage author={ana!} sentAt={at(start, 30)} media={pictures.slice(0, 1)} onOpen={none} />
        <MediaMessage author={ana!} sentAt={at(start, 29)} media={pictures.slice(0, 2)} caption={plainBlocks(CHAT.short)} onOpen={none} />
        <MediaMessage author={ana!} sentAt={at(start, 28)} media={pictures.slice(0, 3)} onOpen={none} />
        <MediaMessage author={ana!} sentAt={at(start, 27)} media={pictures} onOpen={none} />
        <MediaMessage
          author={me!}
          own
          sentAt={at(start, 2)}
          delivery={{ state: "queued", queuedAt: at(start, 2) }}
          media={[
            { ...pictures[0]!, upload: { state: "waiting" } },
            { ...pictures[1]!, id: "u2", upload: { state: "uploading", sentBytes: 1_200_000, totalBytes: 3_000_000 } },
            { ...pictures[2]!, id: "u3", upload: { state: "paused", sentBytes: 1_000_000, totalBytes: 3_000_000 } },
            { ...pictures[3]!, id: "u4", upload: { state: "failed" } },
          ]}
          onRetryUpload={none}
        />
        <MediaMessage author={me!} own sentAt={at(start, 1)} media={[{ ...pictures[4]!, upload: { state: "processing" } }]} />
        <MediaMessage
          author={me!}
          own
          sentAt={at(start, 0)}
          delivery={{ state: "queued", queuedAt: at(start, 0) }}
          media={[{ ...pictures[5]!, id: "u5", upload: { state: "waiting", offline: true } }]}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The picture of a bubble arrives in two steps: the small preview first, blurred, then the sharp file fades in over it. "Load the sharp picture" is the moment the larger size has arrived. -->
<Story name="PictureBubble">
  {#snippet template()}
    <PictureDemo />
  {/snippet}
</Story>

<!-- The worker has not finished: the server's small preview shows, blurred, with a small processing badge in the corner and never an empty box. -->
<Story name="PictureProcessing">
  {#snippet template()}
    <PictureDemo preview />
  {/snippet}
</Story>

<!-- The worker gave up, or took too long: the failure is in the middle with its retry, over the preview. -->
<Story name="PictureFailed">
  {#snippet template()}
    <PictureDemo preview failed />
  {/snippet}
</Story>

<!-- Play, pause, scrub with the slider (or the arrow keys) and change the speed. The waveform is decoration. -->
<Story name="VoicePlayback">
  {#snippet template()}
    <VoiceDemo />
  {/snippet}
</Story>

<Story name="VoiceOwn">
  {#snippet template()}
    <VoiceDemo own />
  {/snippet}
</Story>

<!-- Before the worker is done there are no peaks: flat bars and "Processing". -->
<Story name="VoiceProcessing">
  {#snippet template()}
    <VoiceDemo waveform={false} ready={false} />
  {/snippet}
</Story>

<Story name="VoiceStates">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    {@const [me, ana] = storyAuthors()}
    {@const total = Temporal.Duration.from({ seconds: 42 })}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <VoiceMessage author={ana!} sentAt={at(start, 9)} duration={total} waveform={storyPeaks()} played />
        <VoiceMessage author={ana!} sentAt={at(start, 8)} duration={total} waveform={storyPeaks()} playback={{ state: "playing", position: Temporal.Duration.from({ seconds: 17 }), rate: 1.5 }} onSeek={none} onPause={none} onRate={none} />
        <VoiceMessage
          author={me!}
          own
          sentAt={at(start, 3)}
          duration={total}
          waveform={storyPeaks()}
          delivery={{ state: "queued", queuedAt: at(start, 3) }}
          upload={{ state: "uploading", sentBytes: 400_000, totalBytes: 1_000_000 }}
        />
        <VoiceMessage author={me!} own sentAt={at(start, 2)} duration={total} waveform={storyPeaks()} playedBy={[ana!.name, me!.name]} />
        <VoiceMessage
          author={me!}
          own
          sentAt={at(start, 2)}
          duration={total}
          waveform={storyPeaks()}
          upload={{ state: "failed" }}
          onRetryUpload={none}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- A shared pin: the picture and the label, never the coordinates as text. -->
<Story name="LocationPins">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    {@const [me, ana] = storyAuthors()}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <LocationPinMessage author={ana!} sentAt={at(start, 5)} label={userText(CHAT.short)} accuracy={12} staticMap={storyStaticMap()} onOpen={none} onDirections={none} />
        <LocationPinMessage author={me!} own sentAt={at(start, 4)} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- Default, reconciled (an offline action changed on sync) and the catch-up summary with its jump links. -->
<Story name="SystemEvents">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <SystemEventMessage event="runStarted" at={at(start, 40)} />
        <SystemEventMessage event="hidingEnded" at={at(start, 30)} />
        <SystemEventMessage event="paused" at={at(start, 20)} params={{ name: "Ana" }} />
        <SystemEventMessage event="cardCount" at={at(start, 18)} params={{ count: 4 }} />
        <SystemEventMessage event="found" at={at(start, 10)} />
        <SystemEventMessage event="runStarted" at={at(start, 8)} variant="reconciled" detail={feedMessages.reconciled} />
        <SystemEventMessage
          event="runStarted"
          at={at(start, 2)}
          variant="catchUp"
          away={Temporal.Duration.from({ minutes: 12 })}
          counts={[{ kind: "questions", count: 2, targetId: "q" }, { kind: "curses", count: 1, targetId: "c" }, { kind: "messages", count: 14, targetId: "m" }]}
          onJump={none}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The shell for a card in the feed: kind, title, one summary and the way to the detail page. A card still in the outbox shows its delivery as a block. -->
<Story name="RichCards">
  {#snippet template()}
    {@const start = storyClockStart().add({ hours: 1 })}
    <ClockStage {start} scrub={false}>
      <Stack gap="200">
        <RichCardMessage kind="question" at={at(start, 5)} title={feedMessages.card.title} summary={feedMessages.card.summary} detail={feedMessages.card.detail} onOpen={none} />
        <RichCardMessage kind="curse" at={at(start, 4)} title={feedMessages.card.title} summary={feedMessages.card.summary} onOpen={none}>
          <Text msg={feedMessages.card.payload} role="body" />
        </RichCardMessage>
        <RichCardMessage
          kind="question"
          at={at(start, 1)}
          title={feedMessages.card.title}
          summary={feedMessages.card.summary}
          delivery={{ state: "queued", queuedAt: at(start, 1), deadline: start.add({ minutes: 4 }) }}
          onRetry={none}
          now={start}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<Story name="Reactions">
  {#snippet template()}
    <Stack gap="300">
      <ReactionBar reactions={[{ emoji: "\u{1F44D}", count: 3, own: true }, { emoji: "\u{1F602}", count: 1, own: false }]} onToggle={none} />
      <ReactionBar reactions={[{ emoji: "\u{1F44D}", count: 3, own: true }]} />
    </Stack>
  {/snippet}
</Story>
