<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { feedMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import { CHAT, storyMedia } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import AttachmentTray from "./AttachmentTray.svelte";
  import Composer from "./Composer.svelte";
  import ComposerDemo from "./ComposerDemo.svelte";
  import RecorderDemo from "./RecorderDemo.svelte";
  import RecorderStateDemo from "./RecorderStateDemo.svelte";
  import UploadProgress from "./UploadProgress.svelte";

  const { Story } = defineMeta({
    title: "Feed/Composer",
    component: Composer,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- Type, attach (camera, library, location), reply, send. The mic shows while there is nothing to send. -->
<Story name="Interactive">
  {#snippet template()}
    <ComposerDemo />
  {/snippet}
</Story>

<!-- The Zipped Lip: pressing send asks first, with the reason and "Send anyway". -->
<Story name="SoftBlock">
  {#snippet template()}
    <ComposerDemo softBlock initial={CHAT.short} />
  {/snippet}
</Story>

<!-- Offline: sending stays on, and the line under the field says it goes out later. -->
<Story name="Offline">
  {#snippet template()}
    <ComposerDemo offline initial={CHAT.short} />
  {/snippet}
</Story>

<Story name="Replying">
  {#snippet template()}
    <ComposerDemo reply />
  {/snippet}
</Story>

<Story name="Disabled">
  {#snippet template()}
    <ComposerDemo disabled />
  {/snippet}
</Story>

<Story name="HiderVoiceHint">
  {#snippet template()}
    <ComposerDemo voiceHint />
  {/snippet}
</Story>

<!-- Hold to record and slide to cancel or lock, or tap for hands-free. The fake source moves with the buttons. -->
<Story name="Recorder">
  {#snippet template()}
    <RecorderDemo />
  {/snippet}
</Story>

<!-- Each state of the recorder, held still. -->
<Story name="RecorderIdle">
  {#snippet template()}
    <RecorderStateDemo phase="idle" />
  {/snippet}
</Story>

<!-- Held: a red disc under the finger with a level halo, the pulsing dot, the timer, "Slide to cancel" and the lock pill. -->
<Story name="RecorderHolding">
  {#snippet template()}
    <RecorderStateDemo phase="holding" seconds={3} level={0.35} />
  {/snippet}
</Story>

<!-- Slid most of the way to cancel: the hint follows the finger and fades. -->
<Story name="RecorderSlidingCancel">
  {#snippet template()}
    <RecorderStateDemo phase="holding" seconds={4} cancel={0.7} level={0.2} />
  {/snippet}
</Story>

<!-- Slid most of the way up: the pill shortens and the shackle closes. -->
<Story name="RecorderSlidingLock">
  {#snippet template()}
    <RecorderStateDemo phase="holding" seconds={4} lock={0.75} level={0.2} />
  {/snippet}
</Story>

<!-- Locked: two rows, the track with the timer and the live waveform, then Discard, Pause and Send. -->
<Story name="RecorderLocked">
  {#snippet template()}
    <RecorderStateDemo phase="locked" seconds={12} />
  {/snippet}
</Story>

<!-- Paused in the last minute: the dot greys, Resume takes Pause's place, and the time left shows. -->
<Story name="RecorderPaused">
  {#snippet template()}
    <RecorderStateDemo phase="locked" seconds={252} paused />
  {/snippet}
</Story>

<!-- Slid away: the mic drops into the bin. -->
<Story name="RecorderCancelled">
  {#snippet template()}
    <RecorderStateDemo phase="idle" binning frozenAt={450} />
  {/snippet}
</Story>

<!-- A tap with a finger says how the mic works. -->
<Story name="RecorderTapHint">
  {#snippet template()}
    <RecorderStateDemo phase="idle" hint />
  {/snippet}
</Story>

<!-- A dead input: the recording comes back empty, is not sent, and the bubble says so. -->
<Story name="RecorderSilentInput">
  {#snippet template()}
    <RecorderDemo silent />
  {/snippet}
</Story>

<Story name="RecorderNeedsPermission">
  {#snippet template()}
    <RecorderDemo permission="prompt" />
  {/snippet}
</Story>

<Story name="RecorderShortLimit">
  {#snippet template()}
    <RecorderDemo maxSeconds={20} />
  {/snippet}
</Story>

<!-- Pictures and a location waiting to go out, with their upload state. -->
<Story name="Attachments">
  {#snippet template()}
    {@const pictures = storyMedia(4)}
    <ClockStage start={storyClockStart()} scrub={false}>
      <AttachmentTray
        items={[
          { id: "a", kind: "image", src: pictures[0]!.src, name: feedMessages.name.photo, upload: { state: "uploading", sentBytes: 300_000, totalBytes: 1_000_000 } },
          { id: "b", kind: "image", src: pictures[1]!.src, name: feedMessages.name.photo, upload: { state: "failed" } },
          { id: "c", kind: "video", name: feedMessages.name.video, upload: { state: "waiting" } },
          { id: "d", kind: "location", name: feedMessages.name.location },
        ]}
        onRemove={none}
        onRetry={none}
      />
    </ClockStage>
  {/snippet}
</Story>

<!-- A hider's pictures for a channel seekers read: a small "Hide details" chip, and "Hidden" once something is hidden. -->
<Story name="HideDetails">
  {#snippet template()}
    {@const pictures = storyMedia(2)}
    <AttachmentTray
      items={[
        { id: "a", kind: "image", src: pictures[0]!.src, name: feedMessages.name.photo, redactable: true },
        { id: "b", kind: "image", src: pictures[1]!.src, name: feedMessages.name.photo, redactable: true, redacted: true },
      ]}
      onRemove={none}
      onRedact={none}
    />
  {/snippet}
</Story>

<Story name="UploadStates">
  {#snippet template()}
    <Stack gap="300">
      <UploadProgress upload={{ state: "waiting" }} />
      <UploadProgress upload={{ state: "uploading", sentBytes: 1_200_000, totalBytes: 3_000_000 }} />
      <UploadProgress upload={{ state: "paused", sentBytes: 1_200_000, totalBytes: 3_000_000 }} />
      <UploadProgress upload={{ state: "failed" }} onRetry={none} />
      <UploadProgress upload={{ state: "processing" }} />
      <Stack gap="200">
        <UploadProgress upload={{ state: "uploading", sentBytes: 1_200_000, totalBytes: 3_000_000 }} variant="ring" />
        <UploadProgress upload={{ state: "failed" }} variant="ring" onRetry={none} />
      </Stack>
    </Stack>
  {/snippet}
</Story>
