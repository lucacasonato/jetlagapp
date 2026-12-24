<!--
  Story harness for Composer: it owns the value and the attachments the way
  the screen does, and counts what was sent. Toggles stand in for going
  offline and for the Zipped Lip. Attached files start uploading at once.
-->
<script lang="ts">
  import { feedMessages, feedReadout, gameMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import { storyAuthors } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import Composer from "./Composer.svelte";
  import type { AttachmentItem, ReplyPreview } from "./feed.ts";
  import { fakeRecorder } from "./testing.ts";

  interface Props {
    offline?: boolean;
    softBlock?: boolean;
    reply?: boolean;
    disabled?: boolean;
    voiceHint?: boolean;
    initial?: string;
  }

  const { offline: startOffline = false, softBlock: startBlocked = false, reply = false, disabled = false, voiceHint = false, initial = "" }:
    Props = $props();

  const [, ana] = storyAuthors();
  const source = fakeRecorder();
  const start = storyClockStart();

  // svelte-ignore state_referenced_locally
  let value = $state(initial);
  // svelte-ignore state_referenced_locally
  let offline = $state(startOffline);
  // svelte-ignore state_referenced_locally
  let blocked = $state(startBlocked);
  // svelte-ignore state_referenced_locally
  let replyTo = $state<ReplyPreview | undefined>(
    reply ? { id: "m1", author: ana!.name, excerpt: userText("Anyone near the station?") } : undefined,
  );
  let attachments = $state<AttachmentItem[]>([]);
  let sent = $state(0);
  let overridden = $state(0);
  let counter = $state(0);
  let recorded = $state(0);
  // svelte-ignore state_referenced_locally
  let hint = $state(voiceHint);

  function attach(files: File[]): void {
    for (const file of files) {
      counter += 1;
      attachments = [...attachments, {
        id: `file-${counter}`,
        kind: file.type.startsWith("video/") ? "video" : "image",
        src: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        name: file.type.startsWith("video/") ? feedMessages.name.video : feedMessages.name.photo,
        upload: { state: "uploading", sentBytes: Math.max(1, file.size / 2), totalBytes: Math.max(2, file.size) },
      }];
    }
  }

  function send(options: { override: boolean }): void {
    sent += 1;
    if (options.override) overridden += 1;
    value = "";
    attachments = [];
  }
</script>

<ClockStage {start} scrub={false}>
  <Stack gap="300">
    <Composer
      bind:value
      {attachments}
      {replyTo}
      {offline}
      {disabled}
      disabledReason={disabled ? feedMessages.reason.stale : undefined}
      softBlock={blocked ? { reason: feedMessages.reason.zippedLip } : undefined}
      channel={feedMessages.name.channel}
      voice={{
        source,
        permission: "granted",
        onRecorded: () => (recorded += 1),
      }}
      voiceHint={hint}
      onDismissVoiceHint={() => (hint = false)}
      onSend={send}
      onAttach={attach}
      onAttachLocation={() => {
        counter += 1;
        attachments = [...attachments, { id: `place-${counter}`, kind: "location", name: feedMessages.name.location }];
      }}
      onRemoveAttachment={(id) => (attachments = attachments.filter((a) => a.id !== id))}
      onClearReply={() => (replyTo = undefined)}
    />
    <Inline gap="200" wrap>
      <Button
        label={offline ? gameMessages.action.goOnline : gameMessages.action.goOffline}
        variant="secondary"
        onPress={() => (offline = !offline)}
      />
      <Button
        label={blocked ? feedMessages.action.softBlockOff : feedMessages.action.softBlockOn}
        variant="secondary"
        onPress={() => (blocked = !blocked)}
      />
    </Inline>
    <Text msg={feedReadout.sent(sent)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.overridden(overridden)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.recorded(recorded)} role="footnote" tone="secondary" />
  </Stack>
</ClockStage>
