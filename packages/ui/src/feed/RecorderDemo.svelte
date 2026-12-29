<!--
  Story harness for VoiceRecorder: a fake source that reports time only when
  asked, and counters for what the recorder handed over or dropped. The panel
  covers the box it sits in, as it covers the field of the composer.
-->
<script lang="ts">
  import { feedMessages, feedReadout } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { MicPermission, RecordedVoice } from "./recorder.ts";
  import { fakeRecorder } from "./testing.ts";
  import VoiceRecorder from "./VoiceRecorder.svelte";

  interface Props {
    permission?: MicPermission;
    maxSeconds?: number;
    /** The input records nothing. */
    silent?: boolean;
  }

  const { permission: initial = "granted", maxSeconds = 300, silent = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  const source = fakeRecorder({ silent });
  // svelte-ignore state_referenced_locally
  let permission = $state<MicPermission>(initial);
  let recorded = $state(0);
  let dropped = $state(0);
  let tooShort = $state(0);
  let asked = $state(0);
  let last = $state<Temporal.Duration | undefined>();
  let haptics = $state<string[]>([]);
  let active = $state(false);

  const half = Temporal.Duration.from({ milliseconds: 500 });
  const one = Temporal.Duration.from({ seconds: 1 });
  const ten = Temporal.Duration.from({ seconds: 10 });

  function done(voice: RecordedVoice): void {
    recorded += 1;
    last = voice.duration;
  }
  function advance(by: Temporal.Duration): void {
    source.advance(by);
    source.level(0.6);
  }
</script>

<ClockStage start={storyClockStart()} scrub={false}>
  <Stack gap="300">
    <div class="field" data-active={active || undefined}>
      <VoiceRecorder
        {source}
        {permission}
        maxDuration={Temporal.Duration.from({ seconds: maxSeconds })}
        bind:active
        onRecorded={done}
        onNeedPermission={() => (asked += 1)}
        onDiscard={(reason) => {
          if (reason === "tooShort") tooShort += 1;
          else if (reason !== "tap") dropped += 1;
        }}
        onHaptic={(kind) => (haptics = [...haptics, kind])}
      />
    </div>
    <Inline gap="200" wrap>
      <Button label={feedReadout.advance(half)} variant="secondary" onPress={() => advance(half)} />
      <Button label={feedReadout.advance(one)} variant="secondary" onPress={() => advance(one)} />
      <Button label={feedReadout.advance(ten)} variant="secondary" onPress={() => advance(ten)} />
      <Button label={feedMessages.action.grant} variant="secondary" onPress={() => (permission = "granted")} />
    </Inline>
    <Text msg={feedReadout.recorded(recorded)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.discarded(dropped)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.tooShort(tooShort)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.permissionAsked(asked)} role="footnote" tone="secondary" />
    <Text msg={feedReadout.haptics(haptics.join(" "))} role="footnote" tone="secondary" />
    {#if last !== undefined}
      <Text msg={feedReadout.lastDuration(last)} role="footnote" tone="secondary" />
    {/if}
  </Stack>
</ClockStage>

<style>
  .field {
    position: relative;
    /* Room above for the lock pill. */
    margin-block-start: calc(var(--wp-size-target-min) * 3);
    display: flex;
    justify-content: flex-end;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-hero);
    padding: var(--wp-space-100);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
  }
</style>
